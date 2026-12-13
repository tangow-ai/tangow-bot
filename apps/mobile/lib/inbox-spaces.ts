import type { SpaceBot, SpaceGroup } from "@tangow/contracts";
import type { YourTurnItem } from "@tangow/core";
import { clipText, groupBotsForSidebar, plainText, yourTurnItems } from "@tangow/core";
import type { MobileBot, MobileGroup, MobileSpace } from "./api";
import { adoptDeletedSpaceFallback, rpc, selectedSpaceId, selectSpace } from "./api";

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

/** A line of the Your turn list: the space it opens in and the card's one-line summary. */
export type PendingRow = YourTurnItem & { summary: string };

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

/** The inbox, the person's primary bot first above every space, wherever it lives. */
export function spaceInboxItems(
  spaces: InboxSpace[],
  primaryBotId?: string | null,
): InboxSpaceItem[] {
  const primary = primaryBotId
    ? spaces.flatMap((space) => space.bots).find((bot) => bot.id === primaryBotId)
    : undefined;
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
    for (const group of groupBotsForSidebar(chats, space.botSections)) {
      if (group.title) {
        items.push({ type: "heading", key: `${space.id}:${group.key}`, title: group.title });
      }
      items.push(...group.bots);
    }
    return items;
  });
  return primary ? [{ type: "bot", bot: primary }, ...spaceItems] : spaceItems;
}

/** Everything waiting for the person across spaces, in the shared queue order, each card summed up in one line. */
export function pendingInbox(
  spaces: ReadonlyArray<Pick<MobileSpace, "id" | "name" | "pending">>,
  t: (key: string) => string,
): PendingRow[] {
  return yourTurnItems(spaces).map((item) => ({
    ...item,
    // A channel proposal's text is the server's English title; the thread shows it translated.
    summary: item.card.channel
      ? t("Create channel?")
      : clipText(plainText(item.card.text || item.card.questions?.[0]?.question || ""), 200),
  }));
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
