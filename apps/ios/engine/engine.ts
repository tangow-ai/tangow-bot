import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";
import { characterById } from "@tangow/contracts";
import { groupBotsForSidebar, isWorkingStatus } from "@tangow/core";
import { unwrap, wire } from "./wire.js";

export * from "./conversation.js";
export * from "./face.js";

type Inputs = InferContractRouterInputs<typeof appContract>;
type Outputs = InferContractRouterOutputs<typeof appContract>;
type Reads = { me: Inputs["me"]; "spaces/list": Inputs["spaces"]["list"] };

export function request<K extends keyof Reads>(name: K, input: Reads[K]) {
  return wire(name, input);
}

export function inbox(raw: string, profile: string) {
  const me = unwrap<Outputs["me"]>(profile);
  const { current, spaces } = unwrap<Outputs["spaces"]["list"]>(raw);
  const space = spaces.find((s) => s.id === me.spaceId);
  if (!space || current.id !== space.id) throw Error("Missing space");
  const primary = current.bots.find((b) => b.id === me.primaryBotId);
  const bots = current.bots.filter((b) => b !== primary);
  roster = new Map(current.bots.map((bot) => [bot.id, bot]));
  return JSON.stringify({
    primary: primary ? row(primary) : null,
    sections: groupBotsForSidebar(bots, space.botSections, () => true, {
      keepEmpty: true,
      directMessages: space.directMessages,
    }).map((group) => ({
      id: group.key,
      title: group.title,
      rows: group.bots.map(row),
    })),
  });
}

type Bot = Outputs["spaces"]["list"]["current"]["bots"][number];
let roster = new Map<string, Bot>();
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
