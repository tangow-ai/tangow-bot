import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, EntryId } from "@tangow/contracts";
import { BOTS_SECTION_ICON, characterById, sectionIconOrDefault } from "@tangow/contracts";
import type { InboxSpaceItem } from "@tangow/core";
import {
  applyCollapsedSections,
  canDeleteInboxSpace,
  canOpenBotSharing,
  deviceContextUpdate,
  inboxBlocks,
  isPreviewablePdf,
  isWorkingStatus,
  libraryPreviewFamily,
  spaceHasUnread,
  spaceInboxItems,
  yourTurnItems,
} from "@tangow/core";
import { ALL_SPACES_VIEW_KEY, spaceFold, spaceFoldKey } from "expo-all-spaces";
import { acknowledgeMoves, preview } from "./filing.js";

export * from "./filing.js";

import { libraryView } from "expo-library";
import { present } from "./cards.js";
import { botSpeaker, kept } from "./conversation.js";
import type { Bot, Group } from "./roster.js";
import { initials, roster, waitingRows } from "./roster.js";
import { t } from "./text.js";
import { unwrap, wire } from "./wire.js";

export * from "./bot.js";
export * from "./connectors.js";
export * from "./conversation.js";
export * from "./face.js";
export { releaseReport, reportCall } from "./follow.js";
export * from "./mentions.js";
export * from "./models.js";
export * from "./writing.js";

type Inputs = InferContractRouterInputs<typeof appContract>;
type Outputs = InferContractRouterOutputs<typeof appContract>;
type Reads = {
  "artifacts/list": Inputs["artifacts"]["list"];
  me: Inputs["me"];
  "spaces/list": Inputs["spaces"]["list"];
};

export function request<K extends keyof Reads>(name: K, input: Reads[K]) {
  return wire(name, input);
}

let shelves: (filter: string, results: Record<string, string>) => string;
export const library = (filter: string, results: Record<string, string>) =>
  shelves(filter, results);

/** Reads the inbox, with the sections this device `folded`. */
export function inbox(raw: string, profile: string, folded: string[], version = 0) {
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
  acknowledgeMoves(version);
  shelves = (filter, results) => {
    const loads: Parameters<typeof libraryView>[2] = Object.create(null);
    for (const [spaceId, raw] of Object.entries(results)) {
      try {
        const list = unwrap<Outputs["artifacts"]["list"]>(raw);
        loads[spaceId] = { status: "ok", entries: list.map((entry) => ({ ...entry, spaceId })) };
      } catch {
        loads[spaceId] = { status: "error" };
      }
    }
    const view = libraryView(filter, all, loads, { other: t("Other"), bots: t("Bots") });
    return JSON.stringify({
      ...view,
      items: view.items?.map((item) =>
        item.entries
          ? {
              ...item,
              entries: item.entries.map((entry) => ({
                id: entry.id,
                space: entry.spaceId,
                target: entry.groupId ?? entry.botId,
                group: !!entry.groupId,
                author: entry.botName,
                family: libraryPreviewFamily(entry),
                pdf: isPreviewablePdf(entry),
                versions: entry.versions.map((v) => ({
                  message: v.messageId,
                  file: kept({
                    ...entry,
                    artifactId: v.id,
                    size: v.size,
                    ts: v.createdAt,
                    withTime: true,
                  }),
                })),
              })),
            }
          : item,
      ),
    });
  };
  const bots: Bot[] = all.flatMap((s) => s.bots);
  const groups: Group[] = all.flatMap((s) => s.groups);
  const primary = bots.find((bot) => bot.id === me.primaryBotId);
  roster.viewer = me.userId;
  roster.name = me.name ?? undefined;
  roster.bots = new Map(bots.map((bot) => [bot.id, bot]));
  roster.groups = new Map(groups.map((group) => [group.id, group]));
  waiting = yourTurnItems(spaces);
  arrange = (folded) =>
    all.map((source) => {
      const space = preview({
        ...source,
        groups: source.groups.map((g) => ({ ...g, ...changes.get(g.id) })),
        bots: source.bots.map((b) => ({ ...b, ...changes.get(b.id) })),
      });
      const fold = spaceFold(space, folded, me.primaryBotId);
      const direct = space.directMessages;
      const layout = space.botSections.length
        ? spaceInboxItems(
            { ...space, directMessages: direct && { ...direct, hidden: false } },
            me.primaryBotId,
          )
        : [];
      return {
        allKey: ALL_SPACES_VIEW_KEY,
        foldKey: spaceFoldKey(space.id),
        folded: fold.folded,
        foldNews: fold.news,
        hidden: direct?.hidden,
        named: space.botSections,
        layout: layout.map((item) => {
          if (item.type !== "heading") {
            const chat = item.type === "bot" ? botRow(item.bot) : groupRow(item.group);
            return {
              id: chat.id,
              name: chat.name,
              chat,
              key: JSON.stringify({ type: item.type, [item.type]: { id: chat.id } }),
            };
          }
          const { section, key, title } = item;
          return {
            id: key,
            sectionId: section.id,
            zone: section.zone,
            name:
              section.zone === "bots"
                ? t("Direct messages")
                : section.zone === "unassigned"
                  ? t("Other")
                  : section.zone === "pinned"
                    ? t("Pinned")
                    : title,
            icon:
              section.zone === "bots"
                ? BOTS_SECTION_ICON
                : section.id
                  ? sectionIconOrDefault(section.icon)
                  : undefined,
            key: JSON.stringify({ type: "heading", key, section }),
          };
        }),
        id: space.id,
        name: space.name,
        canRename: source.canRename === true,
        canDelete: spaces.length > 1 && canDeleteInboxSpace(space),
        unread: spaceHasUnread(space, me.primaryBotId),
        items: spaceInboxItems(space, me.primaryBotId),
      };
    });
  return JSON.stringify({
    turns: renderTurns(),
    viewer: me.userId,
    due: me.needsOnboarding,
    personal: me.primarySpaceId,
    current: current.id,
    pages: arrangedPages(folded),
    roster: [...bots.map(botRow), ...groups.map(groupRow)],
    primary: primary ? botRow(primary) : null,
    initials: initials(me.name),
    isDeploymentOwner: me.isDeploymentOwner,
  });
}

let waiting: ReturnType<typeof yourTurnItems> = [];
function renderTurns() {
  waitingRows.clear();
  return waiting.map((item) => {
    const { entryId, runId, groupId, botId, card } = item;
    const id = groupId ?? botId;
    const row = JSON.stringify(["turn", item.spaceId, id, runId, entryId]);
    const entry = entryId as EntryId;
    const prompt = present(card, entry, { itemId: entry, entryId: entry, runId }, !!groupId);
    waitingRows.set(row, { id, group: !!groupId, key: prompt?.key ?? "" });
    const bot = roster.bots.get(botId);
    const group = groupId && roster.groups.get(groupId);
    const chat = group
      ? groupRow(group)
      : !groupId && bot
        ? botRow(bot)
        : {
            id,
            spaceId: item.spaceId,
            name: item.groupName ?? item.botName,
            members: groupId ? [] : undefined,
            preview: "",
            unread: false,
            muted: false,
            avatar: characterById(item.avatarCharacter).id,
            status: "",
            working: false,
          };
    return {
      id: row,
      entryId,
      chat,
      prompt,
      name: item.botName,
      group: item.groupName,
      avatar: characterById(item.avatarCharacter).id,
      space: item.spaceName,
      time: item.createdAt,
    };
  });
}

export function translatedTurns() {
  return JSON.stringify(renderTurns());
}

const changes = new Map<string, { pinned?: boolean; muted?: boolean; notifyOnFinish?: boolean }>();
let arrange: (folded: Set<string>) => {
  id: string;
  name: string;
  unread: boolean;
  items: InboxSpaceItem<Bot, Group>[];
}[] = () => [];

export function organize(id: string, group: boolean, action: string, value: boolean) {
  if (!action) {
    changes.delete(id);
    return JSON.stringify({});
  }
  if (group) {
    const change = action === "pin" ? { pinned: value } : { muted: value };
    changes.set(id, change);
    return wire("groups/update", { groupId: id, ...change });
  }
  if (action !== "mute") throw Error();
  changes.set(id, { notifyOnFinish: !value });
  return wire("bots/update", { botId: id, notifyOnFinish: !value });
}
function arrangedPages(folded: string[]) {
  return arrange(new Set(folded)).map(({ items, ...page }) => ({
    ...page,
    sections: arranged(folded, items),
  }));
}
export function refold(folded: string[]) {
  return JSON.stringify(arrangedPages(folded));
}
function arranged(folded: string[], rowsInSpace: InboxSpaceItem<Bot, Group>[]) {
  return inboxBlocks(applyCollapsedSections(rowsInSpace, new Set(folded))).map(
    ({ key, heading, rows }) => ({
      id: key,
      namedID: heading?.section.id,
      direct: heading?.section.directMessages,

      title:
        heading?.section.zone === "unassigned"
          ? t("Other")
          : heading?.section.zone === "bots"
            ? t("Direct messages")
            : heading?.section.zone === "pinned"
              ? t("Pinned")
              : heading?.title,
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

function chatRow(
  { spaceId, id, name, preview, unread, updatedAt, sectionId }: Bot | Group,
  fallback = "",
) {
  const snippet = preview.trim().split(/\s+/).slice(0, 40).join(" ");
  return {
    spaceId,
    sectionId,
    id,
    name,
    preview: snippet || fallback || t("No messages yet"),
    unread: !!unread,
    updatedAt: snippet ? updatedAt : null,
  };
}

const botRow = (bot: Bot) => ({
  isShared: bot.isShared,
  shared: bot.isOwner === false,
  ...chatRow(bot, bot.title),
  canMute: typeof bot.notifyOnFinish === "boolean" && bot.isOwner !== false,
  muted: bot.isOwner !== false && bot.notifyOnFinish === false,
  avatar: characterById(bot.avatarCharacter).id,
  status: bot.status ?? "",
  working: isWorkingStatus(bot.status),
});

const groupRow = (group: Group) => ({
  ...chatRow(group),
  canMute: true,
  pinned: group.pinned,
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
      const bot = groupId ? undefined : roster.bots.get(botId ?? "");
      const group = roster.groups.get(groupId ?? "");

      const chat = group
        ? groupRow(group)
        : bot
          ? botRow(bot)
          : groupId || botId
            ? {
                id: groupId ?? botId,
                name: (groupId ? hit.groupName : hit.botName) ?? title,
                preview: "",
                unread: false,
                muted: false,
                avatar: "",
                status: "",
                working: false,
                members: groupId ? [] : undefined,
              }
            : undefined;
      return chat
        ? [
            {
              id,
              kind,
              title,
              snippet,
              chat,
              messageId,
              routineId: kind === "routine" && bot?.isOwner !== false ? routineId : undefined,
            },
          ]
        : [];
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
    const { name, email, isDeploymentOwner } = unwrap<Outputs["me"]>(raw);
    return JSON.stringify({ name, email, isDeploymentOwner, initials: initials(name) });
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

export { editError, receipt } from "./cards.js";

export function preference(locale: string, profile: string, timezone: string) {
  const update = profile
    ? deviceContextUpdate(unwrap<Outputs["me"]>(profile), { locale, timezone })
    : { locale };
  return update
    ? wire("preferences/update", update satisfies Inputs["preferences"]["update"])
    : "null";
}

export * from "./creation.js";
export { skillBots, skills } from "./maintenance.js";

export function created(path: string, raw: string, spaceId: string) {
  if (path === "spaces/create") {
    const { id, name } = unwrap<Outputs["spaces"]["create"]>(raw);
    return JSON.stringify({ id, name });
  }
  if (path === "groups/create") {
    const group = { ...unwrap<Outputs["groups"]["create"]>(raw), spaceId };
    roster.groups.set(group.id, group);
    return JSON.stringify({ id: group.id, name: group.name, chat: groupRow(group) });
  }
  const bot = { ...unwrap<Outputs["bots"]["create"]>(raw), spaceId };
  roster.bots.set(bot.id, bot);
  return JSON.stringify({ id: bot.id, name: bot.name, chat: botRow(bot) });
}

export function candidates(path: string, raw: string, name: string) {
  const rows =
    path === "spaces/create"
      ? unwrap<Outputs["spaces"]["list"]>(raw).spaces.filter((s) => s.canRename === true)
      : path === "groups/create"
        ? unwrap<Outputs["groups"]["list"]>(raw).filter((g) => g.canManage === true)
        : unwrap<Outputs["bots"]["list"]>(raw).filter((b) => b.isOwner === true && !b.archivedAt);
  return JSON.stringify(
    rows.map((row) => ({
      id: row.id,
      raw: row.name === name ? JSON.stringify({ json: row }) : undefined,
    })),
  );
}

import { threadBotActions } from "expo-thread-menu";

export function threadMenu(shared: boolean, primary: boolean, isShared: boolean) {
  const actions = threadBotActions(shared, {
    openSettings: () => "settings",
    ...(canOpenBotSharing({ isShared }, primary) ? { share: () => "share" } : {}),
    openComputer: () => "computer",
    clear: () => "clear",
    archive: () => "archive",
    remove: () => "remove",
  });
  return JSON.stringify(
    actions.map(({ label, destructive, onPress }) => ({ id: onPress(), label, destructive })),
  );
}

import { resolveAccessInput } from "expo-access";
import { normalizeApiBase } from "expo-endpoint";

export function endpoint(input: string) {
  return JSON.stringify(normalizeApiBase(input));
}

export function accessInput(
  url: string,
  clientId: string,
  supplied: boolean,
  previous: string,
  savedId: string,
) {
  // The Keychain secret stays in Swift. Only ask whether to retain it.
  const stored = savedId ? { origin: previous, clientId: savedId, clientSecret: "saved" } : null;
  const result = resolveAccessInput(
    { clientId, clientSecret: supplied ? "entered" : "" },
    stored,
    url,
  );
  return JSON.stringify({ keep: !!result && !supplied, clientId: result?.clientId });
}

export { debug } from "./follow.js";
export { liveStatus } from "./maintenance.js";
export { screenAllowed, screenEvent } from "./screen.js";
