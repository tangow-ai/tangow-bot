import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";
import { BOTS_SECTION_ICON, characterById, sectionIconOrDefault } from "@tangow/contracts";
import type { InboxSpaceItem } from "@tangow/core";
import {
  applyCollapsedSections,
  inboxBlocks,
  isWorkingStatus,
  spaceInboxItems,
} from "@tangow/core";
import { unwrap, wire } from "./wire.js";

export * from "./conversation.js";
export * from "./face.js";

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
  const { bots } = current;
  const primary = bots.find((bot) => bot.id === me.primaryBotId);
  roster = new Map(bots.map((bot) => [bot.id, bot]));
  items = spaceInboxItems({ ...space, bots, groups: [] }, me.primaryBotId);
  return JSON.stringify({
    roster: bots.map(row),
    primary: primary ? row(primary) : null,
    space: space.name,
    initials: initials(me.name),
    sections: arranged(folded),
  });
}

/** At most two. Whole characters: Swift refuses half an emoji, and the inbox with it. */
const initials = (name?: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .flatMap((word) => [...word].slice(0, 1))
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

/** The inbox last read, folded anew. */
export function sections(folded: string[]) {
  return JSON.stringify(arranged(folded));
}

function arranged(folded: string[]) {
  return inboxBlocks(applyCollapsedSections(items, new Set(folded))).map(
    ({ key, heading, rows }) => ({
      id: key,
      title: heading?.title,
      icon:
        heading?.section.zone === "bots"
          ? BOTS_SECTION_ICON
          : heading && sectionIconOrDefault(heading.section.icon),
      folded: !!heading?.section.collapsed,
      news: !!heading?.section.hiddenUnread,
      rows: rows.flatMap((item) => (item.type === "bot" ? [row(item.bot)] : [])),
    }),
  );
}

type Bot = Outputs["spaces"]["list"]["current"]["bots"][number];
let roster = new Map<string, Bot>();
let items: InboxSpaceItem<Bot, never>[] = [];
const row = (bot: Bot) => {
  const snippet = bot.preview.trim().split(/\s+/).slice(0, 40).join(" ");
  return {
    id: bot.id,
    name: bot.name,
    preview: snippet || bot.title || "No messages yet",
    unread: !!bot.unread,
    muted: bot.isOwner === true && !bot.notifyOnFinish,
    avatar: characterById(bot.avatarCharacter).id,
    updatedAt: snippet ? bot.updatedAt : null,
    status: bot.status ?? "",
    working: isWorkingStatus(bot.status),
  };
};

export function search(q: string) {
  return wire("search/query", { q } satisfies Inputs["search"]["query"]);
}

export function results(raw: string) {
  const { hits } = unwrap<Outputs["search"]["query"]>(raw);
  return JSON.stringify(
    hits.flatMap(({ botId, kind, title, snippet, messageId, artifactId, routineId, url }) => {
      if (!["conversation", "message", "file", "link", "routine"].includes(kind)) return [];
      const id = JSON.stringify([kind, botId, messageId, artifactId, routineId, url]);
      const bot = botId && roster.get(botId);
      if (!bot || (kind === "routine" && bot.isOwner !== false)) return [];
      return [{ id, kind, title, snippet, chat: row(bot) }];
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
