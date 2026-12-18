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
