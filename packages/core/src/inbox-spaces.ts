import type { Space, SpaceBot, SpaceGroup } from "@tangow/contracts";
import { groupBotsForSidebar } from "./bot-sections.js";

/** What the inbox reads of a chat; each client lists its own shape of it. */
type InboxChat = { id: string; unread: boolean; sectionId: string | null };

export type InboxSpace<
  Bot extends InboxChat = SpaceBot,
  Group extends InboxChat & { pinned: boolean } = SpaceGroup,
> = Pick<Space, "id" | "name" | "isDefault" | "hasContent" | "canDelete" | "botSections"> & {
  bots: Bot[];
  groups: Group[];
  /** Absent from a server older than this app: Direct messages then stays last. */
  directMessages?: Space["directMessages"];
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

export type InboxSpaceItem<Bot = SpaceBot, Group = SpaceGroup> =
  | { type: "bot"; bot: Bot; sectionKey?: string }
  | { type: "group"; group: Group; sectionKey?: string }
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

/** Whether a space holds an unread chat, the primary bot aside: it has its own tab. */
export function spaceHasUnread(
  space: {
    bots: readonly { id: string; unread: boolean }[];
    groups: readonly { unread: boolean }[];
  },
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
export function spaceInboxItems<
  Bot extends InboxChat,
  Group extends InboxChat & { pinned: boolean },
>(
  space: Pick<Space, "id" | "botSections"> & {
    bots: readonly Bot[];
    groups: readonly Group[];
    directMessages?: Space["directMessages"];
  },
  primaryBotId?: string | null,
): InboxSpaceItem<Bot, Group>[] {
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
  return zones.flatMap((zone): InboxSpaceItem<Bot, Group>[] => {
    const key = `${space.id}:${zone.key}`;
    // Rows without a header carry no key: a fold saved while it had one must not hide them for good.
    const sectionKey = zone.title ? key : undefined;
    const rows = zone.bots.map(
      (row): InboxSpaceItem<Bot, Group> =>
        row.type === "bot"
          ? { type: "bot", bot: row.bot, sectionKey }
          : { type: "group", group: row.group, sectionKey },
    );
    if (!zone.title) return rows;
    const sectionId = zone.key.startsWith("section:") ? zone.key.slice(8) : undefined;
    const heading: InboxSpaceItem<Bot, Group> = {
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
export function applyCollapsedSections<
  Bot extends { unread: boolean },
  Group extends { unread: boolean },
>(
  items: InboxSpaceItem<Bot, Group>[],
  collapsed: ReadonlySet<string>,
): InboxSpaceItem<Bot, Group>[] {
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
export type InboxBlock<Bot = SpaceBot, Group = SpaceGroup> = {
  key: string;
  heading?: Extract<InboxSpaceItem<Bot, Group>, { type: "heading" }>;
  rows: Exclude<InboxSpaceItem<Bot, Group>, { type: "heading" }>[];
};

/** Gathers the list into its sections, so each section's rows can sit in one card. */
export function inboxBlocks<Bot, Group>(
  items: InboxSpaceItem<Bot, Group>[],
): InboxBlock<Bot, Group>[] {
  const blocks: InboxBlock<Bot, Group>[] = [];
  for (const item of items) {
    const last = blocks.at(-1);
    if (item.type === "heading") blocks.push({ key: item.key, heading: item, rows: [] });
    else if (last && last.heading?.key === item.sectionKey) last.rows.push(item);
    else blocks.push({ key: `rows:${blocks.length}`, rows: [item] });
  }
  return blocks;
}
