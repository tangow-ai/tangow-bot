import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { useWheelPull } from "./use-wheel-pull";

// A finger's swipe is the browser's own scroll, and its page is chosen once that scroll rests; a
// browser that never says so keeps the dots and the menu.
const TOUCH_SWIPES = "onscrollend" in window && navigator.maxTouchPoints > 0;

/**
 * The column's pages side by side, one shown at a time. A finger on a touch screen scrolls from
 * one to the next; on a trackpad, whose momentum would run past them, the page resists first.
 */
export function SpacePager({
  pages,
  activeId,
  swipeId,
  onSwipe,
  onSettle,
  children,
}: {
  pages: string[];
  activeId: string;
  /** The page nearest to view while a swipe runs, else null. */
  swipeId: string | null;
  onSwipe: (id: string) => void;
  onSettle: (id: string) => void;
  children: (id: string) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const near = pages.indexOf(swipeId ?? activeId);
  const pulling = useWheelPull(ref, pages.length > 1, { pages, activeId, onSwipe, onSettle });
  // Checked after every render: a hidden column cannot scroll, so it catches up once shown.
  useLayoutEffect(() => {
    const pager = ref.current;
    const page = pager?.children[near];
    if (!pager || !page || swipeId !== null) return;
    const off = page.getBoundingClientRect().left - pager.getBoundingClientRect().left;
    if (off !== 0) pager.scrollLeft += off;
  });
  return (
    <div
      ref={ref}
      data-testid="space-pager"
      onScroll={(event) => {
        const { page, offset } = nearestPage(event.currentTarget);
        const id = pages[page];
        // At rest on the active page, the scroll came from the effect above, not from a swipe.
        if (id && id !== swipeId && (swipeId !== null || offset > 1)) onSwipe(id);
      }}
      onScrollEnd={(event) => {
        if (pulling.current) return;
        const id = pages[nearestPage(event.currentTarget).page];
        if (id && swipeId !== null) onSettle(id);
      }}
      className={`flex min-h-0 flex-1 overflow-y-hidden no-scrollbar overscroll-x-contain ${
        TOUCH_SWIPES && pages.length > 1
          ? "snap-x snap-mandatory overflow-x-auto"
          : "overflow-x-hidden"
      }`}
    >
      {pages.map((id, index) => (
        <div
          key={id}
          inert={id !== activeId || undefined}
          className="flex min-h-0 w-full shrink-0 snap-start snap-always overflow-x-clip"
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* The neighbours are drawn only while a swipe can bring them into view. */}
            {index === near || (swipeId !== null && Math.abs(index - near) === 1)
              ? children(id)
              : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The page nearest to view, and how far it still is from its place. */
function nearestPage(pager: HTMLElement): { page: number; offset: number } {
  // Right to left, the scroll runs below zero.
  const scrolled = Math.abs(pager.scrollLeft);
  const page = Math.round(scrolled / (pager.clientWidth || 1));
  return { page, offset: Math.abs(scrolled - page * pager.clientWidth) };
}
