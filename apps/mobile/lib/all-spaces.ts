import type { InboxSpace } from "./inbox-spaces";
import { spaceHasUnread } from "./inbox-spaces";

/** Kept with the folds, so the view and each fold come back together on this device. */
export const ALL_SPACES_VIEW_KEY = "view:all-spaces";

/** The fold key of a whole space, apart from its sections' `<spaceId>:<zone>` keys. */
export function spaceFoldKey(spaceId: string): string {
  return `space:${spaceId}`;
}

/**
 * The space whose chats run under the top of the list, named over it: the last one whose name has
 * reached the top. None while the list rests at its start. `tops` are the names' offsets in the
 * list, in order; `offset` is how far it has scrolled.
 */
export function stuckSpaceIndex(tops: readonly number[], offset: number): number {
  "worklet";
  if (offset <= 2) return -1;
  let stuck = -1;
  for (let index = 0; index < tops.length; index++) {
    if (tops[index]! <= offset + 4) stuck = index;
  }
  return stuck;
}

/** A space's name in the all-spaces list: folded or not, and, folded, whether it hides a new chat. */
export function spaceFold(
  space: Pick<InboxSpace, "id" | "bots" | "groups">,
  collapsed: ReadonlySet<string>,
  primaryBotId?: string | null,
): { folded: boolean; news: boolean } {
  const folded = collapsed.has(spaceFoldKey(space.id));
  return { folded, news: folded && spaceHasUnread(space, primaryBotId) };
}
