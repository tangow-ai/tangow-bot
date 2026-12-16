import type { SpaceBot, SpaceGroup } from "@tangow/contracts";
import { groupBotsForSidebar } from "@tangow/core";
import type { MobileBot, MobileGroup, MobileSpace } from "./api";
import { adoptDeletedSpaceFallback, rpc, selectedSpaceId, selectSpace } from "./api";
import { t } from "./i18n";

export type InboxSpace = Pick<
  MobileSpace,
  "id" | "name" | "isDefault" | "hasContent" | "canDelete" | "botSections"
> & {
  bots: (MobileBot | SpaceBot)[];
  groups: (MobileGroup | SpaceGroup)[];
};

export type InboxSpaceItem =
  | { type: "bot"; bot: MobileBot | SpaceBot }
  | { type: "group"; group: MobileGroup | SpaceGroup }
  | { type: "heading"; key: string; title: string; space?: InboxSpace };

export function canDeleteInboxSpace(
  space: Pick<InboxSpace, "isDefault" | "hasContent" | "canDelete">,
) {
  return !space.isDefault && !space.hasContent && space.canDelete === true;
}

/** How many chats the inbox shows unread across every space: the app icon badge. */
export function unreadConversationCount(
  spaces: ReadonlyArray<{
    bots: ReadonlyArray<{ unread: boolean }>;
    groups: ReadonlyArray<{ unread: boolean }>;
  }>,
): number {
  return spaces.reduce(
    (total, space) =>
      total +
      space.bots.filter((bot) => bot.unread).length +
      space.groups.filter((group) => group.unread).length,
    0,
  );
}

/** The person's primary bot, wherever it lives. */
export function primaryInboxBot<Bot extends { id: string }>(
  spaces: readonly { bots: readonly Bot[] }[],
  primaryBotId?: string | null,
): Bot | undefined {
  return primaryBotId
    ? spaces.flatMap((space) => space.bots).find((bot) => bot.id === primaryBotId)
    : undefined;
}

/** The inbox, the person's primary bot first above every space, wherever it lives. */
export function spaceInboxItems(
  spaces: InboxSpace[],
  primaryBotId?: string | null,
): InboxSpaceItem[] {
  const primary = primaryInboxBot(spaces, primaryBotId);
  const spaceItems = spaces.flatMap((space): InboxSpaceItem[] => {
    const chats = [
      ...space.bots
        .filter((chat) => chat.id !== primary?.id)
        // A server older than this app may still send a bot's `pinned`; only a group pins.
        .map((chat) => ({ type: "bot" as const, bot: chat, ...chat, pinned: false })),
      ...space.groups.map((chat) => ({ type: "group" as const, group: chat, ...chat })),
    ];
    const items: InboxSpaceItem[] = [];
    if (spaces.length > 1 || !space.isDefault || space.bots.length + space.groups.length === 0) {
      items.push({ type: "heading", key: space.id, title: space.name, space });
    }
    for (const group of groupBotsForSidebar(
      chats,
      space.botSections,
      (chat) => chat.type === "bot",
    )) {
      const title =
        group.key === "bots"
          ? t("Direct messages")
          : group.key === "unassigned" && group.title
            ? t("Unassigned")
            : group.title;
      if (title) {
        items.push({ type: "heading", key: `${space.id}:${group.key}`, title });
      }
      items.push(...group.bots);
    }
    return items;
  });
  return primary ? [{ type: "bot", bot: primary }, ...spaceItems] : spaceItems;
}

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
