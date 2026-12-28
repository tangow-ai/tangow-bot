import type { ReactNode } from "react";
import { memo, useRef } from "react";
import type { NearPage } from "./use-page-swipe";
import { pageAfter, usePageSwipe } from "./use-page-swipe";

/**
 * The column's pages, one shown at a time. A sideways swipe, on a trackpad or a touch screen,
 * brings the next one in; the header follows it through `near`.
 */
export function SpacePager({
  pages,
  activeId,
  near,
  onSettle,
  children,
}: {
  pages: string[];
  activeId: string;
  near: NearPage;
  onSettle: (id: string) => void;
  children: (id: string) => ReactNode;
}) {
  const pager = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const swiping = usePageSwipe({ pager, track, pages, activeId, near, onSettle });
  return (
    <div
      ref={pager}
      data-testid="space-pager"
      className="relative min-h-0 flex-1 touch-pan-y touch-pinch-zoom overflow-hidden overscroll-x-contain"
    >
      <div ref={track} className="absolute inset-0">
        {/* The neighbours are drawn only while a swipe can bring them into view. */}
        {(swiping ? [-1, 0, 1] : [0]).map((place) => {
          const id = pageAfter(pages, activeId, place) ?? activeId;
          return (
            <div
              key={id}
              inert={place !== 0 || undefined}
              className="absolute inset-0 flex flex-col"
              style={place ? { transform: `translateX(${place * 100}%)` } : undefined}
            >
              <Page id={id}>{children}</Page>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Drawn again only when the column is, not when a swipe starts or ends. */
const Page = memo(function Page({
  id,
  children,
}: {
  id: string;
  children: (id: string) => ReactNode;
}) {
  return children(id);
});
