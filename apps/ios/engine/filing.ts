import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, BotSection } from "@tangow/contracts";
import { SECTION_ICON_IDS, sectionIconOrDefault } from "@tangow/contracts";
import type { InboxSpace, InboxSpaceItem } from "@tangow/core";
import { applyDrop, organizeDrop } from "expo-sections";
import type { Bot, Group } from "./roster.js";
import { unwrap, wire } from "./wire.js";

type Inputs = InferContractRouterInputs<typeof appContract>;
type List = InferContractRouterOutputs<typeof appContract>["spaces"]["list"];
type Fields = Record<string, string>;
type Drop = NonNullable<ReturnType<typeof organizeDrop>>;
type Move = { space: string; drop?: Drop; hidden?: boolean; saved?: number };
const moves = new Map<string, Move>();
export function settleMove(key: string, saved: number) {
  const move = moves.get(key);
  if (move && saved) move.saved = saved;
  else moves.delete(key);
  return "{}";
}
export function acknowledgeMoves(version: number) {
  for (const [key, move] of moves) if (move.saved && move.saved <= version) moves.delete(key);
}

export function preview(space: InboxSpace<Bot, Group>) {
  let state = {
    sections: space.botSections,
    directMessages: space.directMessages ?? null,
    bots: space.bots,
    groups: space.groups,
  };
  for (const move of moves.values()) {
    if (move.space !== space.id) continue;
    if (move.hidden !== undefined && state.directMessages)
      state.directMessages = { ...state.directMessages, hidden: move.hidden };
    if (!move.drop) continue;
    const drop = move.drop;
    if (drop.type === "sections" && !sameMembers(state.sections, drop.sectionIds)) continue;
    state = applyDrop(state, drop);
  }
  return {
    ...space,
    ...state,
    botSections: state.sections,
    directMessages: state.directMessages ?? undefined,
  };
}

function sameMembers(sections: BotSection[], ids: string[]) {
  return sections.length === ids.length && sections.every((s) => ids.includes(s.id));
}

export function filingDrop(keys: string[], from: number, to: number) {
  const items = keys.map((key): InboxSpaceItem => JSON.parse(key));
  const drop = organizeDrop(items, [from], to);
  if (!drop) return "null";
  if (drop.type === "chat")
    return JSON.stringify({
      [drop.kind === "bot" ? "botId" : "groupId"]: drop.id,
      sectionId: drop.sectionId ?? "",
    });
  const previous = items.flatMap((item) =>
    item.type === "heading" && item.section.id ? [item.section.id] : [],
  );
  return JSON.stringify({
    previous: JSON.stringify(previous),
    order: JSON.stringify(drop),
    row: items[from]?.type === "heading" ? items[from].key : "",
  });
}

export function sectionList(raw: string) {
  return JSON.stringify(
    unwrap<BotSection[]>(raw).map((s) => ({ ...s, icon: sectionIconOrDefault(s.icon) })),
  );
}

export function filingRequest(space: string, key: string, fields: Fields) {
  const { botId, groupId, sectionId, name, hidden, order, icon } = fields;
  if (fields.remove)
    return wire("botSections/remove", {
      sectionId: fields.remove,
    } satisfies Inputs["botSections"]["remove"]);
  if (name || icon) {
    const object = icon ? sectionIconOrDefault(icon) : undefined;
    if (sectionId)
      return wire("botSections/update", {
        sectionId,
        name,
        icon: object,
      } satisfies Inputs["botSections"]["update"]);
    if (name)
      return wire("botSections/create", {
        botId,
        groupId,
        name,
        icon: object,
      } satisfies Inputs["botSections"]["create"]);
  }
  if (hidden) {
    const value = hidden === "true";
    moves.set(key, { space, hidden: value });
    return wire("botSections/setDirectMessagesHidden", {
      hidden: value,
    } satisfies Inputs["botSections"]["setDirectMessagesHidden"]);
  }
  if (order) {
    const drop: Extract<Drop, { type: "sections" }> = JSON.parse(order);
    moves.set(key, { space, drop });
    return wire("botSections/reorder", {
      sectionIds: drop.sectionIds,
      directMessagesAt: drop.directMessagesAt,
    } satisfies Inputs["botSections"]["reorder"]);
  }
  const id = botId ?? groupId;
  if (!id) return wire("botSections/list", {});
  const destination = sectionId || null;
  moves.set(key, {
    space,
    drop: { type: "chat", kind: botId ? "bot" : "group", id, sectionId: destination },
  });
  return botId
    ? wire("bots/update", { botId, sectionId: destination } satisfies Inputs["bots"]["update"])
    : wire("groups/update", {
        groupId: id,
        sectionId: destination,
      } satisfies Inputs["groups"]["update"]);
}

export function filingCheck(raw: string, space: string, fields: Fields, before: boolean) {
  const list = unwrap<List>(raw);
  const page = list.spaces.find((s) => s.id === space);
  if (!page || list.current.id !== space) throw Error();
  const sections = page.botSections;
  if (fields.order) {
    const { sectionIds, directMessagesAt } = JSON.parse(fields.order);
    if (before)
      return JSON.stringify(
        JSON.stringify(sections.map((s) => s.id)) === fields.previous &&
          sameMembers(sections, sectionIds),
      );
    return JSON.stringify(
      JSON.stringify(sections.map((s) => s.id)) === JSON.stringify(sectionIds) &&
        (directMessagesAt === undefined ||
          (page.directMessages?.position ?? sections.length) === directMessagesAt),
    );
  }
  if (fields.hidden)
    return JSON.stringify(page.directMessages?.hidden === (fields.hidden === "true"));
  if (fields.remove) return JSON.stringify(!sections.some((s) => s.id === fields.remove));
  const chat = fields.botId
    ? list.current.bots.find((b) => b.id === fields.botId)
    : list.current.groups.find((g) => g.id === fields.groupId);
  if (fields.name || fields.icon) {
    const section = sections.find((s) => s.id === (fields.sectionId ?? chat?.sectionId));
    return JSON.stringify(
      !!section &&
        (!fields.name || section.name === fields.name) &&
        (!fields.icon || section.icon === fields.icon),
    );
  }
  return JSON.stringify(!!chat && (chat.sectionId ?? "") === fields.sectionId);
}

export function filingIcons() {
  return JSON.stringify(SECTION_ICON_IDS);
}
