/**
 * The space Home switches the inbox to: the page the person left the pager on, once it rests and
 * no other switch is under way. `requestedId` is the space the app last asked for or followed, so
 * a space changed elsewhere (a chat opened from Your turn, a new space) is never switched back.
 */
export function spaceToCommit({
  shownId,
  requestedId,
  resting,
  blocked,
}: {
  shownId: string | undefined;
  requestedId: string | undefined;
  resting: boolean;
  blocked: boolean;
}): string | undefined {
  if (!resting || blocked || !shownId || shownId === requestedId) return undefined;
  return shownId;
}

/**
 * The pager loops: past the last page comes the first, before the first the last. Its offset, in
 * pages, runs from -1 to `count` over a copy of each end; this is the page an offset shows.
 */
export function ringIndex(index: number, count: number): number {
  "worklet";
  return ((index % count) + count) % count;
}

/** How far, in pages, a page is from the pager's offset, the short way round the loop. */
export function ringDistance(position: number, index: number, count: number): number {
  "worklet";
  const distance = Math.abs(ringIndex(position, count) - index);
  return Math.min(distance, count - distance);
}
