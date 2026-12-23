import type { ThreadView } from "@tangow/core";
import type { ReactNode, RefObject } from "react";
import {
  Component,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { transcriptEnd } from "../../lib/transcript-scroll";

type Rows = ThreadView["rows"];
type Mounted = { rows: Rows; start: number };
export type PrepareJump = (rowId: string, scroll: () => void) => void;

/** Rows mounted before the first paint, from the end; as many again while they leave the view short. */
const FIRST_ROWS = 16;
/** Rows mounted at a time once the thread shows: few, so no step holds up a tap or a key. */
const GROW_ROWS = 8;
/** A distant jump has to reach its target quickly. Mounting all 200 rows at once stalls input. */
const JUMP_ROWS = 48;
/** After a gesture, the wait before the thread grows again: past a card's flight and a smooth scroll's start. */
const QUIET_MS = 1500;
const ROW = ":scope > [data-message-id]";

/** Where the topmost row still shown stands in `rows`; -1 when none of the mounted rows is left. */
function topMounted(rows: Rows, mounted: Mounted | null): number {
  if (!mounted) return -1;
  if (mounted.rows === rows) return mounted.start;
  const first = mounted.rows[mounted.start];
  if (!first) return -1;
  const index = rows.findIndex((row) => row.item.id === first.item.id);
  if (index >= 0) return index;
  const held = new Set(mounted.rows.slice(mounted.start).map((row) => row.item.id));
  return rows.findIndex((row) => held.has(row.item.id));
}

/** Where the topmost mounted row stands in the scrolled content. */
function rowsTop(scroller: HTMLElement): number {
  const row = scroller.querySelector(ROW);
  if (!row) return 0;
  return (
    row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  );
}

/** Keys that reach past the mounted rows: the browser's find, select all, the top, the previous control. */
function reachesWholeThread(event: KeyboardEvent, scroller: HTMLElement): boolean {
  const target = event.target instanceof Element ? event.target : null;
  const modified = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (key === "f3" || (modified && (key === "f" || key === "g"))) return true;
  if (key === "tab") return event.shiftKey && scroller.contains(target);
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return false;
  return key === "home" || (modified && (key === "a" || key === "arrowup"));
}

/**
 * The rows the transcript mounts, always up to its true end. A long thread first mounts the rows its
 * end shows, then the earlier ones a few at a time while nobody touches it. A mounted row stays
 * mounted, so what it holds (an open step, a half-filled card, a selection) stays too.
 */
export function useMountedRows({
  scrollRef,
  followingRef,
  rows,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  followingRef: RefObject<boolean>;
  rows: Rows;
}) {
  const mounted = useRef<Mounted | null>(null);
  const [upTo, setUpTo] = useState<string | null>(null);
  /** A jump waiting for its rows; its scroll runs once they are mounted. */
  const pendingJump = useRef<{ first: string; scroll: () => void } | null>(null);
  const quietAt = useRef(0);
  const jumpingUntil = useRef(0);
  const holdJump = useCallback(() => {
    quietAt.current = performance.now() + QUIET_MS;
    jumpingUntil.current = quietAt.current;
  }, []);
  // The scroll `KeepPlace` last set: its scroll event is nobody's gesture.
  const placedAt = useRef<number | null>(null);
  const top = topMounted(rows, mounted.current);
  const asked = rows.findIndex((row) => row.item.id === upTo);
  // Another page of the history took the place of every mounted row: it starts from its own end.
  const replaced = top < 0;
  const start = replaced
    ? Math.max(0, rows.length - FIRST_ROWS)
    : asked < 0
      ? top
      : Math.min(asked, top);
  const partial = start > 0;

  const reveal = useCallback((count: number) => {
    const shown = mounted.current;
    if (shown?.start) setUpTo(shown.rows[Math.max(0, shown.start - count)]?.item.id ?? null);
  }, []);

  const fillView = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller?.clientHeight || !mounted.current?.start) return;
    const viewTop = followingRef.current ? transcriptEnd(scroller) : scroller.scrollTop;
    if (viewTop < rowsTop(scroller)) reveal(FIRST_ROWS);
  }, [followingRef, reveal, scrollRef]);

  useLayoutEffect(() => {
    mounted.current = { rows, start };
    if (replaced) setUpTo(null);
    fillView();
  }, [rows, start, replaced, fillView]);

  // Let React yield to input while a distant reply brings a whole page into view. Scroll only
  // once KeepPlace has anchored the newly mounted rows, or it would cancel the smooth scroll.
  useLayoutEffect(() => {
    const jump = pendingJump.current;
    if (!jump) return;
    const index = rows.findIndex((row) => row.item.id === jump.first);
    // Rows that left meanwhile are no reason to wait: the jump looks for its message itself.
    if (index >= 0 && index < start) return;
    pendingJump.current = null;
    holdJump();
    jump.scroll();
  }, [rows, start, holdJump]);

  const mount = useCallback<PrepareJump>(
    (rowId, scroll) => {
      pendingJump.current = null;
      holdJump();
      const shown = mounted.current;
      const index = shown?.rows.findIndex((row) => row.item.id === rowId) ?? -1;
      if (!shown?.start || index < 0 || index - FIRST_ROWS >= shown.start) return scroll();
      // With the rows above it, which let it reach the middle of the view.
      const first = shown.rows[Math.max(0, index - FIRST_ROWS)]?.item.id;
      if (!first) return scroll();
      pendingJump.current = { first, scroll };
      startTransition(() => reveal(JUMP_ROWS));
    },
    [holdJump, reveal],
  );
  const mountAll = useCallback(() => {
    const first = mounted.current?.rows[0];
    if (!first) return;
    flushSync(() => setUpTo(first.item.id));
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || start === 0) return;
    let timer: number | undefined;
    const grow = () => {
      // Hidden behind the Library or Your turn: the observer below resumes when it shows again.
      if (!scroller.clientHeight) return;
      if (pendingJump.current) {
        startTransition(() => reveal(JUMP_ROWS));
        return;
      }
      const wait = quietAt.current - performance.now();
      if (wait > 0) timer = window.setTimeout(grow, wait);
      else startTransition(() => reveal(GROW_ROWS));
    };
    timer = window.setTimeout(grow);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            fillView();
            window.clearTimeout(timer);
            timer = window.setTimeout(grow);
          });
    observer?.observe(scroller);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [rows, start, fillView, reveal, scrollRef]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !partial) return;
    const hold = () => {
      quietAt.current = performance.now() + QUIET_MS;
    };
    const gesture = () => {
      pendingJump.current = null;
      jumpingUntil.current = 0;
      hold();
    };
    const onScroll = () => {
      if (performance.now() < jumpingUntil.current) return;
      if (followingRef.current || scroller.scrollTop === placedAt.current) return;
      hold();
      if (scroller.scrollTop < rowsTop(scroller) + scroller.clientHeight) reveal(FIRST_ROWS);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (reachesWholeThread(event, scroller)) {
        pendingJump.current = null;
        mountAll();
      } else if (event.target instanceof Node && scroller.contains(event.target)) hold();
    };
    // A native menu or the browser’s Find bar can take focus without a key event.
    const exposeText = () => {
      if (scroller.clientHeight && document.visibilityState === "visible") mountAll();
    };
    const onSelect = (event: Event) => {
      if (event.target === document.body || event.target === document.documentElement) exposeText();
    };
    window.addEventListener("blur", exposeText);
    scroller.addEventListener("contextmenu", exposeText);
    document.addEventListener("selectstart", onSelect);
    const gestures = ["pointerdown", "pointerup", "wheel"] as const;
    for (const type of gestures) scroller.addEventListener(type, gesture, { passive: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("blur", exposeText);
      scroller.removeEventListener("contextmenu", exposeText);
      document.removeEventListener("selectstart", onSelect);
      for (const type of gestures) scroller.removeEventListener(type, gesture);
      scroller.removeEventListener("scroll", onScroll);
      document.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [partial, followingRef, mountAll, reveal, scrollRef]);

  return { start, placedAt, pendingJump, mount, mountAll };
}

type KeepPlaceProps = {
  scrollRef: RefObject<HTMLDivElement | null>;
  /** What tops the list: the rows on screen hold their place when it changes. */
  top: string;
  onMoved: (by: number) => void;
  children: ReactNode;
};

type Seen = { scrollTop: number; rows: { row: Element; rect: DOMRect }[] };

/** Holds the rows on screen where they are while rows mount above them. Only a class sees the list just before it changes. */
export class KeepPlace extends Component<KeepPlaceProps> {
  /**
   * What the last step fell short of, rounded by the browser or stopped at the list's edge, and where it
   * left the list. The next step makes up for it, unless the person has scrolled since.
   */
  private short = { by: 0, at: 0 };

  override getSnapshotBeforeUpdate(previous: KeepPlaceProps): Seen | null {
    const scroller = this.props.scrollRef.current;
    if (previous.top === this.props.top || !scroller?.clientHeight) return null;
    const view = scroller.getBoundingClientRect();
    return {
      scrollTop: scroller.scrollTop,
      rows: [...scroller.querySelectorAll(ROW)]
        .map((row) => ({ row, rect: row.getBoundingClientRect() }))
        .filter(({ rect }) => rect.bottom > view.top && rect.top < view.bottom),
    };
  }

  override componentDidUpdate(_props: KeepPlaceProps, _state: unknown, seen: Seen | null) {
    const scroller = this.props.scrollRef.current;
    const kept = seen?.rows.find(({ row }) => row.isConnected);
    if (!scroller || !seen || !kept) return;
    // Chrome's own scroll anchoring may have moved the list already, to the pixel; Safari has none.
    const off = kept.row.getBoundingClientRect().top - kept.rect.top;
    const by = off + (this.short.at === seen.scrollTop ? this.short.by : 0);
    const from = scroller.scrollTop;
    scroller.scrollTop = from + by;
    this.short = { by: by - (scroller.scrollTop - from), at: scroller.scrollTop };
    this.props.onMoved(scroller.scrollTop - seen.scrollTop);
  }

  override render() {
    return this.props.children;
  }
}
