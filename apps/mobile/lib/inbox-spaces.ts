import type { SpaceBot, SpaceGroup } from "@tangow/contracts";
import type {
  InboxBlock as CoreInboxBlock,
  InboxSpace as CoreInboxSpace,
  InboxSpaceItem as CoreInboxSpaceItem,
} from "@tangow/core";
import type { MobileBot, MobileGroup } from "./api";
import { adoptDeletedSpaceFallback, rpc, selectedSpaceId, selectSpace } from "./api";

// The current space's chats come from the live lists, the others from the spaces snapshot.
type InboxBot = MobileBot | SpaceBot;
type InboxGroup = MobileGroup | SpaceGroup;
export type InboxSpace = CoreInboxSpace<InboxBot, InboxGroup>;
export type InboxSpaceItem = CoreInboxSpaceItem<InboxBot, InboxGroup>;
export type InboxBlock = CoreInboxBlock<InboxBot, InboxGroup>;

export async function selectInboxSpace(spaceId: string, refresh: () => Promise<void>) {
  if (!(await selectSpace(spaceId).catch(() => false))) return false;
  await refresh();
  return true;
}

export async function retryInboxSpaceFallback(spaceId: string, refresh: () => Promise<void>) {
  if (!(await adoptDeletedSpaceFallback(spaceId))) return false;
  await refresh();
  return true;
}

// Return the selection to retry if native storage fails after a successful deletion.
// The inbox must not refresh against the deleted selection in that case.
export async function removeInboxSpace(
  spaceId: string,
  refresh: () => Promise<void>,
): Promise<string | null> {
  const response = await rpc<{ ok: true; activeSpaceId: string }>("spaces/remove", { spaceId });
  if (selectedSpaceId() === spaceId) {
    if (await selectSpace(response.activeSpaceId).catch(() => false)) {
      await refresh();
      return null;
    }
    const durable = await adoptDeletedSpaceFallback(response.activeSpaceId);
    await refresh();
    return durable ? null : response.activeSpaceId;
  }
  await refresh();
  return null;
}
