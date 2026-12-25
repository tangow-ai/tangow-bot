import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";
import { BOTS_SECTION_ICON, characterById, sectionIconOrDefault } from "@tangow/contracts";
import type { InboxSpaceItem } from "@tangow/core";
import {
  applyCollapsedSections,
  inboxBlocks,
  isWorkingStatus,
  spaceHasUnread,
  spaceInboxItems,
} from "@tangow/core";
import { botSpeaker } from "./conversation.js";
import type { Bot, Group } from "./roster.js";
import { initials, roster } from "./roster.js";
import { unwrap, wire } from "./wire.js";

export * from "./conversation.js";
export * from "./face.js";
export * from "./mentions.js";

type Inputs = InferContractRouterInputs<typeof appContract>;
type Outputs = InferContractRouterOutputs<typeof appContract>;
type Reads = { me: Inputs["me"]; "spaces/list": Inputs["spaces"]["list"] };

export function request<K extends keyof Reads>(name: K, input: Reads[K]) {
  return wire(name, input);
}

/** Reads the inbox, with the sections this device `folded`. */
export function inbox(raw: string, profile: string, folded: string[]) {
  const me = unwrap<Outputs["me"]>(profile);
  const { current, spaces } = unwrap<Outputs["spaces"]["list"]>(raw);
  const space = spaces.find((s) => s.id === me.spaceId);
  if (!space || current.id !== space.id) throw Error("Missing space");
  const all = spaces.map((space) => {
    const source = space.id === current.id ? current : space;
    return {
      ...space,
      bots: source.bots.map((bot) => ({ ...bot, spaceId: space.id })),
      groups: source.groups.map((group) => ({ ...group, spaceId: space.id })),
    };
  });
  const bots: Bot[] = all.flatMap((s) => s.bots);
  const groups: Group[] = all.flatMap((s) => s.groups);
  const primary = bots.find((bot) => bot.id === me.primaryBotId);
  roster.viewer = me.userId;
  roster.bots = new Map(bots.map((bot) => [bot.id, bot]));
  roster.groups = new Map(groups.map((group) => [group.id, group]));
  pages = all.map((space) => ({
    id: space.id,
    name: space.name,
    unread: spaceHasUnread(space, me.primaryBotId),
    items: spaceInboxItems(space, me.primaryBotId),
  }));
  return JSON.stringify({
    viewer: me.userId,
    current: current.id,
    pages: arrangedPages(folded),
    roster: [...bots.map(botRow), ...groups.map(groupRow)],
    primary: primary ? botRow(primary) : null,
    initials: initials(me.name),
  });
}

let pages: { id: string; name: string; unread: boolean; items: InboxSpaceItem<Bot, Group>[] }[] =
  [];
function arrangedPages(folded: string[]) {
  return pages.map(({ items, ...page }) => ({ ...page, sections: arranged(folded, items) }));
}
export function refold(folded: string[]) {
  return JSON.stringify(arrangedPages(folded));
}
function arranged(folded: string[], rowsInSpace: InboxSpaceItem<Bot, Group>[]) {
  return inboxBlocks(applyCollapsedSections(rowsInSpace, new Set(folded))).map(
    ({ key, heading, rows }) => ({
      id: key,
      title: heading?.section.zone === "unassigned" ? "Other" : heading?.title,
      icon:
        heading?.section.zone === "bots"
          ? BOTS_SECTION_ICON
          : heading?.section.zone === "named"
            ? sectionIconOrDefault(heading.section.icon)
            : undefined,
      folded: !!heading?.section.collapsed,
      news: !!heading?.section.hiddenUnread,
      rows: rows.map((item) => (item.type === "bot" ? botRow(item.bot) : groupRow(item.group))),
    }),
  );
}

function chatRow({ spaceId, id, name, preview, unread, updatedAt }: Bot | Group, fallback = "") {
  const snippet = preview.trim().split(/\s+/).slice(0, 40).join(" ");
  return {
    spaceId,
    id,
    name,
    preview: snippet || fallback || "No messages yet",
    unread: !!unread,
    updatedAt: snippet ? updatedAt : null,
  };
}

const botRow = (bot: Bot) => ({
  ...chatRow(bot, bot.title),
  muted: bot.isOwner !== false && bot.notifyOnFinish === false,
  avatar: characterById(bot.avatarCharacter).id,
  status: bot.status ?? "",
  working: isWorkingStatus(bot.status),
});

const groupRow = (group: Group) => ({
  ...chatRow(group),
  muted: !!group.muted,
  avatar: "",
  status: "",
  working: false,
  members: group.members.map(botSpeaker),
});

export function search(q: string) {
  return wire("search/query", { q } satisfies Inputs["search"]["query"]);
}

export function results(raw: string) {
  const { hits } = unwrap<Outputs["search"]["query"]>(raw);
  return JSON.stringify(
    hits.flatMap((hit) => {
      const { kind, title, snippet, botId, groupId } = hit;
      const { messageId, artifactId, routineId, url } = hit;
      if (!["conversation", "message", "file", "link", "routine"].includes(kind)) return [];
      const id = JSON.stringify([kind, botId ?? groupId, messageId, artifactId, routineId, url]);
      const bot = roster.bots.get(botId ?? "");
      const group = roster.groups.get(groupId ?? "");
      if (kind === "routine" && bot?.isOwner !== false) return [];
      const chat = group ? groupRow(group) : bot && botRow(bot);
      return chat ? [{ id, kind, title, snippet, chat, messageId }] : [];
    }),
  );
}

export function settingsRequest(path: string, id: string, value: boolean) {
  switch (path) {
    case "bots/remove":
      return wire(path, { botId: id, deleteMemories: value } satisfies Inputs["bots"]["remove"]);
    case "bots/restore":
      return wire(path, { botId: id } satisfies Inputs["bots"]["restore"]);
    case "groups/remove":
    case "groups/leave":
    case "groups/restore":
      return wire(path, { groupId: id } satisfies Inputs["groups"]["restore"]);
    case "autoReview/set":
      return wire(path, { enabled: value } satisfies Inputs["autoReview"]["set"]);
    default:
      return wire(path, {});
  }
}

export function settingsReply(path: string, raw: string) {
  if (path === "me") {
    const { name, email } = unwrap<Outputs["me"]>(raw);
    return JSON.stringify({ name, email, initials: initials(name) });
  }
  if (path === "spaces/list") {
    const { current, spaces } = unwrap<Outputs["spaces"]["list"]>(raw);
    return JSON.stringify(spaces.find((space) => space.id === current.id)?.canRename === true);
  }
  if (path === "decision/providerConfig") return JSON.stringify(unwrap(raw) === null);
  if (path === "groups/listArchived")
    return JSON.stringify(
      unwrap<Outputs["groups"]["listArchived"]>(raw).map(({ id, name, canManage }) => ({
        id,
        name,
        canManage: canManage === true,
      })),
    );
  if (path === "bots/listArchived")
    return JSON.stringify(
      unwrap<Outputs["bots"]["listArchived"]>(raw).map(({ id, name }) => ({ id, name })),
    );
  return JSON.stringify(unwrap(raw));
}

export { editError } from "./cards.js";
