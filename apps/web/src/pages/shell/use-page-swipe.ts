import type { RefObject } from "react";
import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LONG_PRESS_MS } from "./use-long-press";

/** Without a wheel event for this long (ms), the fingers have let go. */
const RELEASE_MS = 120;
/** Slower than this (px per ms) is the tail of the momentum, which holds nothing in place. */
const CREEP = 0.1;
/** After a flick the momentum may stutter: only a longer pause (ms) ends it. */
const MOMENTUM_GAP_MS = 250;
/** Released, a page would still travel its speed over this long (ms): past half, it is the next. */
const THROW_MS = 300;
/** Slower than this (px per ms) a wheel drags the page, and only a pause lets go of it. */
const FLICK = 0.45;
/** From this speed (px per ms) a flick needs no more proof. The page never moves faster. */
const FASTEST = 1.2;
/** Speed is read over this long (ms): single events come merged, or late. */
const SPEED_MS = 60;
/** The critically damped spring a released page lands on, per ms. */
const SPRING = 0.018;
/** Once the page has left, this far (px) straight up or down is a scroll of its list. */
const SCROLL_AGAIN = 12;
/** A finger that moved this far (px) swipes; the rows' long press gives up at 10. */
const TOUCH_SLOP = 11;

/** The page nearest to view during a swipe, followed without redrawing the lists. */
export type NearPage = {
  get: () => string | null;
  set: (id: string | null) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createNearPage(): NearPage {
  let near: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => near,
    set: (id) => {
      if (id === near) return;
      near = id;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The page `step` places after `id`; past the last comes the first, as on the iPhone. */
export function pageAfter(pages: string[], id: string, step: number): string | undefined {
  return pages[(pages.indexOf(id) + step + pages.length) % pages.length];
}

/** The speed of the last moves, in px per ms. */
function speedometer() {
  let moves: { at: number; delta: number }[] = [];
  return {
    clear: () => {
      moves = [];
    },
    add: (delta: number, at: number) => {
      const last = moves.at(-1);
      moves = moves.filter((move) => move === last || at - move.at <= SPEED_MS);
      moves.push({ at, delta });
      const [first, ...rest] = moves;
      // The first move is how the time starts, not a distance covered in it.
      if (!first || !rest.length) return delta / RELEASE_MS;
      const moved = rest.reduce((sum, move) => sum + move.delta, 0);
      return moved / Math.max(at - first.at, 8);
    },
  };
}

type PageSwipe = {
  pager: RefObject<HTMLElement | null>;
  track: RefObject<HTMLElement | null>;
  pages: string[];
  activeId: string;
  near: NearPage;
  onSettle: (id: string) => void;
};

/**
 * Two fingers on a trackpad, or one on a touch screen, move the track. The page stays under the
 * fingers, then lands on itself or its neighbour at the speed it was let go: one page per swipe.
 * A browser never says when the fingers leave a trackpad, so the wheel's own speed tells it.
 * Returns whether a swipe runs, when the neighbours have to be drawn.
 */
export function usePageSwipe(props: PageSwipe): boolean {
  const { pager, track, activeId } = props;
  const enabled = props.pages.length > 1;
  const [swiping, setSwiping] = useState(false);
  const latest = useRef(props);
  const reset = useRef(() => {});
  // Declared first: the effects below read this render's pages.
  useLayoutEffect(() => {
    latest.current = props;
  });
  // The page swiped to is now the active one, drawn in its place: the track goes back to its own.
  useLayoutEffect(() => reset.current(), [activeId]);

  useEffect(() => {
    const view = pager.current;
    const moved = track.current;
    if (!view || !moved || !enabled) return;
    let phase: "rest" | "held" | "back" | "onward" = "rest";
    // How far the track is from its place, in px: above zero toward the next page.
    let offset = 0;
    let frame = 0;
    let timer = 0;

    const draw = () => {
      moved.style.transform = `translate3d(${-offset}px, 0, 0)`;
      const { pages, activeId, near } = latest.current;
      const past = Math.abs(offset) > view.clientWidth / 2;
      near.set(past ? (pageAfter(pages, activeId, Math.sign(offset)) ?? null) : activeId);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
    const rest = () => {
      stop();
      phase = "rest";
      offset = 0;
      moved.style.transform = "";
      moved.style.willChange = "";
      latest.current.near.set(null);
      setSwiping(false);
    };
    reset.current = rest;

    const follow = (delta: number) => {
      stop();
      if (phase === "rest") {
        moved.style.willChange = "transform";
        // The page moves at once; its neighbours are drawn in the gaps between frames.
        startTransition(() => setSwiping(true));
      }
      phase = "held";
      const width = view.clientWidth;
      offset = Math.max(-width, Math.min(width, offset + delta));
      draw();
    };
    const land = (velocity: number) => {
      stop();
      const width = view.clientWidth;
      const thrown = offset + velocity * THROW_MS;
      const step = Math.sign(offset);
      const onward = Math.abs(thrown) > width / 2 && Math.sign(thrown) === step;
      phase = onward ? "onward" : "back";
      const end = onward ? step * width : 0;
      const start = offset - end;
      // Any faster and the page would run past its place.
      const limit = Math.abs(start) * SPRING;
      const kept = Math.max(-limit, Math.min(limit, velocity));
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const startedAt = performance.now();
      const tick = (now: number) => {
        const t = Math.max(0, now - startedAt);
        const left = (start + (kept + SPRING * start) * t) * Math.exp(-SPRING * t);
        const landed = reduced || Math.abs(left) < 0.5;
        offset = end + (landed ? 0 : left);
        draw();
        if (!landed) {
          frame = requestAnimationFrame(tick);
          return;
        }
        if (!onward) return rest();
        const { pages, activeId, onSettle } = latest.current;
        setSwiping(false);
        onSettle(pageAfter(pages, activeId, step) ?? activeId);
        // A switch that never came leaves the page where it was.
        timer = window.setTimeout(rest, RELEASE_MS);
      };
      frame = requestAnimationFrame(tick);
    };

    let axis: "x" | "y" | null = null;
    let sumX = 0;
    let sumY = 0;
    let lastEvent = Number.NEGATIVE_INFINITY;
    const speed = speedometer();
    let velocity = 0;
    let fastest = 0;
    // The page has left on a flick: what is left of its momentum moves nothing.
    let spent = 0;
    let slowest = 0;
    let pushes = 0;
    let upright = 0;

    const onWheel = (event: WheelEvent) => {
      // A pinch arrives as a wheel with Ctrl held.
      if (event.ctrlKey) return;
      const gap = event.timeStamp - lastEvent;
      lastEvent = event.timeStamp;
      if (gap > (spent ? MOMENTUM_GAP_MS : RELEASE_MS)) {
        axis = null;
        sumX = sumY = fastest = spent = 0;
        speed.clear();
      }
      sumX += event.deltaX;
      sumY += event.deltaY;
      // The first few pixels decide: a scroll that leans sideways stays a scroll.
      if (!axis && Math.hypot(sumX, sumY) >= 6) {
        axis = Math.abs(sumX) > Math.abs(sumY) * 1.5 ? "x" : "y";
      }
      if (spent) {
        const scrolls = Math.abs(event.deltaY) > Math.abs(event.deltaX) * 1.5;
        upright = scrolls ? upright + Math.abs(event.deltaY) : 0;
        if (upright >= SCROLL_AGAIN) axis = "y";
      }
      if (axis === "y") return;
      // Browsers only let a whole scroll be taken over from its first event.
      if (event.cancelable && (axis === "x" || Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
        event.preventDefault();
      }
      if (axis !== "x") return;
      velocity = speed.add(event.deltaX, event.timeStamp);
      if (spent) {
        // Momentum only slows down: speeding up again, or turning back, is a new push. One fast
        // event is not enough: a page busy with the switch gets them late.
        const ahead = velocity * spent;
        pushes = ahead > slowest * 1.6 + 0.4 || ahead < -0.4 ? pushes + 1 : 0;
        slowest = Math.min(slowest, Math.max(ahead, 0));
        if (phase === "onward" || pushes < 3) return;
        fastest = spent = 0;
      }
      if (phase === "onward" || (phase !== "rest" && Math.abs(velocity) < CREEP)) return;
      const most = FASTEST * (gap > RELEASE_MS ? 16 : Math.max(gap, 16));
      follow(Math.max(-most, Math.min(most, event.deltaX)));
      const now = Math.abs(velocity);
      fastest = Math.max(fastest, now);
      const width = view.clientWidth;
      const gone = Math.abs(offset);
      // Fingers that only slow down are as good as gone, if their speed carries the page past half.
      const flicked =
        velocity * offset > 0 &&
        ((now >= FASTEST && gone > width * 0.15) ||
          (fastest >= FLICK && now < fastest * 0.75 && gone + now * THROW_MS > width / 2));
      if (flicked || gone >= width) {
        spent = Math.sign(offset);
        slowest = Number.POSITIVE_INFINITY;
        pushes = upright = 0;
        land(Math.max(-FASTEST, Math.min(FASTEST, velocity)));
      } else {
        timer = window.setTimeout(() => land(0), RELEASE_MS);
      }
    };

    let finger: { id: number; x: number; y: number; at: number; swipes: boolean } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !event.isPrimary || phase !== "rest") return;
      velocity = 0;
      speed.clear();
      const { pointerId, clientX, clientY, timeStamp } = event;
      finger = { id: pointerId, x: clientX, y: clientY, at: timeStamp, swipes: false };
    };
    const onPointerMove = (event: PointerEvent) => {
      if (finger?.id !== event.pointerId) return;
      const delta = finger.x - event.clientX;
      if (!finger.swipes) {
        const down = Math.abs(event.clientY - finger.y);
        if (Math.hypot(delta, down) < TOUCH_SLOP) return;
        // Held still for that long, it has opened a row's menu.
        const pressed = event.timeStamp - finger.at >= LONG_PRESS_MS;
        if (pressed || Math.abs(delta) <= down) {
          finger = null;
          return;
        }
        finger.swipes = true;
        view.setPointerCapture(event.pointerId);
      } else {
        velocity = speed.add(delta, event.timeStamp);
        follow(delta);
      }
      finger.x = event.clientX;
      finger.at = event.timeStamp;
    };
    const onPointerUp = (event: PointerEvent) => {
      if (finger?.id !== event.pointerId) return;
      // A finger that held still before leaving throws nothing.
      const held = event.type === "pointercancel" || event.timeStamp - finger.at > 80;
      finger = null;
      if (phase === "held") land(held ? 0 : velocity);
    };

    // React listens passively, which could not keep the browser from scrolling too.
    view.addEventListener("wheel", onWheel, { passive: false });
    view.addEventListener("pointerdown", onPointerDown);
    view.addEventListener("pointermove", onPointerMove);
    view.addEventListener("pointerup", onPointerUp);
    view.addEventListener("pointercancel", onPointerUp);
    return () => {
      view.removeEventListener("wheel", onWheel);
      view.removeEventListener("pointerdown", onPointerDown);
      view.removeEventListener("pointermove", onPointerMove);
      view.removeEventListener("pointerup", onPointerUp);
      view.removeEventListener("pointercancel", onPointerUp);
      rest();
      reset.current = () => {};
    };
  }, [pager, track, enabled]);
  return swiping;
}
