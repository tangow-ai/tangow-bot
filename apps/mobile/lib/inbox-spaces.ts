import type { PendingItem, SpaceBot, SpaceGroup } from "@tangow/contracts";
import { groupBotsForSidebar } from "@tangow/core";
import type { MobileBot, MobileGroup, MobileSpace } from "./api";
import { adoptDeletedSpaceFallback, rpc, selectedSpaceId, selectSpace } from "./api";
import { rosterMuted } from "./shared-bot";

export type InboxSpace = Pick<
  MobileSpace,
  "id" | "name" | "isDefault" | "hasContent" | "canDelete" | "botSections"
> & {
  bots: (MobileBot | SpaceBot)[];
  groups: (MobileGroup | SpaceGroup)[];
  /** Absent from a server older than this app: Direct messages then stays last. */
  directMessages?: MobileSpace["directMessages"];
};

/** What a section header stands for: a named section (with its object) or a zone without one. */
export type InboxSection = {
  zone: "pinned" | "unassigned" | "named" | "bots";
  /** Set for a named section. */
  id?: string;
  icon?: string;
  spaceId: string;
  collapsed?: boolean;
  /** Collapsed while one of its hidden rows is unread. */
  hiddenUnread?: boolean;
  /** Offered in the header's menu when it changes what the list shows. */
  directMessages?: "hide" | "show";
};

export type InboxSpaceItem =
  | { type: "bot"; bot: MobileBot | SpaceBot; sectionKey?: string }
  | { type: "group"; group: MobileGroup | SpaceGroup; sectionKey?: string }
  | { type: "heading"; key: string; title: string; section: InboxSection };

const ZONES: Record<string, InboxSection["zone"]> = {
  pinned: "pinned",
  unassigned: "unassigned",
  bots: "bots",
};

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

/** Your turn already signals the whole conversation while any of its cards waits. */
export function unreadTabDots(
  spaces: readonly Pick<InboxSpace, "bots" | "groups">[],
  pending: readonly Pick<PendingItem, "botId" | "groupId">[],
  primaryBotId?: string | null,
  owners?: ReadonlyMap<string, boolean>,
) {
  const waiting = new Set(pending.map((item) => item.groupId ?? item.botId));
  let primary = false;
  let home = false;
  for (const { bots, groups } of spaces) {
    for (const bot of bots) {
      if (!bot.unread || waiting.has(bot.id)) continue;
      if (rosterMuted(bot) && owners?.get(bot.id) !== false) continue;
      if (bot.id === primaryBotId) primary = true;
      else home = true;
    }
    home ||= groups.some((group) => group.unread && !group.muted && !waiting.has(group.id));
  }
  return { primary, home };
}

/** Whether a space holds an unread chat, the primary bot aside: it has its own tab. */
export function spaceHasUnread(
  space: Pick<InboxSpace, "bots" | "groups">,
  primaryBotId?: string | null,
): boolean {
  return (
    space.bots.some((bot) => bot.unread && bot.id !== primaryBotId) ||
    space.groups.some((group) => group.unread)
  );
}

/**
 * One space's inbox: its chats by section, empty sections included, then the bots left in no
 * section under Direct messages. The primary bot has its own tab.
 */
export function spaceInboxItems(
  space: Pick<InboxSpace, "id" | "bots" | "groups" | "botSections" | "directMessages">,
  primaryBotId?: string | null,
): InboxSpaceItem[] {
  const chats = [
    ...space.bots
      .filter((chat) => chat.id !== primaryBotId)
      // A server older than this app may still send a bot's `pinned`; only a group pins.
      .map((chat) => ({ type: "bot" as const, bot: chat, ...chat, pinned: false })),
    ...space.groups.map((chat) => ({ type: "group" as const, group: chat, ...chat })),
  ];
  const zones = groupBotsForSidebar(chats, space.botSections, (chat) => chat.type === "bot", {
    keepEmpty: true,
    directMessages: space.directMessages,
  });
  // Hiding needs a section to show it again from; showing is offered only while bots are hidden.
  const canHide = space.directMessages !== undefined && space.botSections.length > 0;
  const hiddenBots =
    canHide &&
    space.directMessages?.hidden === true &&
    chats.some(
      (chat) =>
        chat.type === "bot" && !space.botSections.some((section) => section.id === chat.sectionId),
    );
  return zones.flatMap((zone): InboxSpaceItem[] => {
    const key = `${space.id}:${zone.key}`;
    // Rows without a header carry no key: a fold saved while it had one must not hide them for good.
    const sectionKey = zone.title ? key : undefined;
    const rows = zone.bots.map(
      (row): InboxSpaceItem =>
        row.type === "bot"
          ? { type: "bot", bot: row.bot, sectionKey }
          : { type: "group", group: row.group, sectionKey },
    );
    if (!zone.title) return rows;
    const sectionId = zone.key.startsWith("section:") ? zone.key.slice(8) : undefined;
    const heading: InboxSpaceItem = {
      type: "heading",
      key,
      title: zone.title,
      section: {
        zone: ZONES[zone.key] ?? "named",
        id: sectionId,
        icon: space.botSections.find((section) => section.id === sectionId)?.icon,
        spaceId: space.id,
        directMessages:
          zone.key === "bots" && canHide ? "hide" : sectionId && hiddenBots ? "show" : undefined,
      },
    };
    return [heading, ...rows];
  });
}

/** Marks each section's collapsed state, hides a collapsed section's rows, and flags the unread it hides. */
export function applyCollapsedSections(
  items: InboxSpaceItem[],
  collapsed: ReadonlySet<string>,
): InboxSpaceItem[] {
  const hiddenUnread = new Set<string>();
  const visible = items.filter((item) => {
    if (item.type === "heading" || !item.sectionKey || !collapsed.has(item.sectionKey)) return true;
    if ((item.type === "bot" ? item.bot : item.group).unread) hiddenUnread.add(item.sectionKey);
    return false;
  });
  return visible.map((item) =>
    item.type === "heading"
      ? {
          ...item,
          section: {
            ...item.section,
            collapsed: collapsed.has(item.key),
            hiddenUnread: hiddenUnread.has(item.key),
          },
        }
      : item,
  );
}

/** One section on Home: its header, when it has one, and its rows, drawn together in one card. */
export type InboxBlock = {
  key: string;
  heading?: Extract<InboxSpaceItem, { type: "heading" }>;
  rows: Exclude<InboxSpaceItem, { type: "heading" }>[];
};

/** Gathers the list into its sections, so each section's rows can sit in one card. */
export function inboxBlocks(items: InboxSpaceItem[]): InboxBlock[] {
  const blocks: InboxBlock[] = [];
  for (const item of items) {
    const last = blocks.at(-1);
    if (item.type === "heading") blocks.push({ key: item.key, heading: item, rows: [] });
    else if (last && last.heading?.key === item.sectionKey) last.rows.push(item);
    else blocks.push({ key: `rows:${blocks.length}`, rows: [item] });
  }
  return blocks;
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
