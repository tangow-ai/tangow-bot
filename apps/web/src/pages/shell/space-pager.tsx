import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";

// A page is chosen once its scroll rests; a browser that never says so keeps the dots and the menu.
const SWIPES = "onscrollend" in window;

/**
 * The column's pages side by side, one shown at a time. A sideways trackpad or touch swipe is the
 * browser's own scroll, so the page follows the fingers and snaps to the next one on release.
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
        const id = pages[nearestPage(event.currentTarget).page];
        if (id && swipeId !== null) onSettle(id);
      }}
      className={`flex min-h-0 flex-1 snap-x snap-mandatory overflow-y-hidden no-scrollbar overscroll-x-contain ${
        SWIPES && pages.length > 1 ? "overflow-x-auto" : "overflow-x-hidden"
      }`}
    >
      {pages.map((id, index) => (
        <div
          key={id}
          inert={id !== activeId || undefined}
          className="flex min-h-0 w-full shrink-0 snap-start snap-always flex-col"
        >
          {/* The neighbours are drawn only while a swipe can bring them into view. */}
          {index === near || (swipeId !== null && Math.abs(index - near) === 1)
            ? children(id)
            : null}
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
