/** What the pinned page has measured so far, in points: the target row, its viewport, its content. */
export interface PinnedJumpLayout {
  rowY: number;
  rowHeight: number;
  viewport: number;
  content: number;
}

/**
 * Where the pinned page scrolls to show its target row: the row's top just under the header, and
 * never past the page's end, which stops above the composer. So a short card shows whole above the
 * composer and a tall one shows its top. Null until the viewport is measured and the content
 * reaches past the row and the composer.
 */
export function pinnedJumpOffset(
  layout: PinnedJumpLayout,
  composerHeight: number,
  topInset: number,
): number | null {
  const { rowY, rowHeight, viewport, content } = layout;
  if (!viewport || content < rowY + rowHeight + composerHeight) return null;
  return Math.min(Math.max(0, rowY - topInset), Math.max(0, content - viewport));
}
