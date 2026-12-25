import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";
import type { ComposerMention, MentionPickerConnector, MentionPickerRoutine } from "@tangow/core";
import {
  buildComposerMentionOptions,
  insertMentionToken,
  mentionQueryAt,
  writtenLanguage,
} from "@tangow/core";
import { requestedLocale, speechLocaleFor } from "expo-dictation";
import { recentWriting } from "./conversation.js";
import { roster } from "./roster.js";
import { unwrap, wire } from "./wire.js";

type Inputs = InferContractRouterInputs<typeof appContract>;
type Outputs = InferContractRouterOutputs<typeof appContract>;

/** The routines and connectors a conversation can name, as last read. */
const shelves = new Map<
  string,
  { routines: MentionPickerRoutine[]; connectors: MentionPickerConnector[] }
>();

/** The bots and groups of the conversation's own space, whichever one Home shows. */
function around(id: string, group: boolean) {
  const { spaceId } = (group ? roster.groups : roster.bots).get(id) ?? {};
  const here = (chat: { spaceId?: string }) => !!spaceId && chat.spaceId === spaceId;
  return {
    bots: [...roster.bots.values()].filter(here),
    groups: [...roster.groups.values()].filter(here),
  };
}

/** What to read for `stock`: each bot's routines, then the connections and their catalog. */
export function sources(id: string, group: boolean) {
  const routines = around(id, group).bots.map(({ id: botId }) =>
    wire("routines/list", { botId } satisfies Inputs["routines"]["list"]),
  );
  const catalog = wire("connections/catalog", {} satisfies Inputs["connections"]["catalog"]);
  return `[${[...routines, wire("connections/list", {}), catalog]}]`;
}

/** Takes the answers to `sources` in, in their order; one that failed is empty and offers nothing. */
export function stock(id: string, raws: string[]) {
  const read = <T>(raw = "") => (raw ? unwrap<T[]>(raw) : []);
  const connected = read<Outputs["connections"]["list"][number]>(raws.at(-2)).filter(
    ({ status }) => status === "connected",
  );
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const others = read<Outputs["connections"]["catalog"][number]>(raws.at(-1)).filter(
    (item) =>
      !item.connected &&
      !item.noAuth &&
      !connected.some((c) => same(c.provider, item.slug) || same(c.displayName, item.name)),
  );
  shelves.set(id, {
    routines: raws.slice(0, -2).flatMap((raw) =>
      read<Outputs["routines"]["list"][number]>(raw).map(({ id, name, crons, botId }) => ({
        id,
        name,
        crons,
        botId,
        botName: roster.bots.get(botId)?.name,
      })),
    ),
    connectors: [
      ...connected.map(({ id, displayName }) => ({
        id,
        name: displayName,
        authStatus: "connected" as const,
        connectionId: id,
      })),
      ...others.map(({ connectorId, slug, name }) => ({
        id: `catalog:${connectorId}:${slug}`,
        name,
        authStatus: "needs_auth" as const,
      })),
    ],
  });
  return "true";
}

/** What to offer for the name being typed at the `caret`, unless a picked one stands there. */
export function mentions(id: string, group: boolean, draft: string, caret: number, past: number[]) {
  const typed = mentionQueryAt(draft, caret);
  if (!typed || past.includes(typed.start)) return "[]";
  const { bots, groups } = around(id, group);
  return JSON.stringify(
    buildComposerMentionOptions({
      query: typed.query,
      includeEveryone: group,
      currentGroupId: group ? id : null,
      currentBotId: group ? null : id,
      bots,
      groups: groups.map(({ id, name, members }) => ({
        id,
        name,
        botIds: members.map(({ botId }) => botId),
      })),
      routines: shelves.get(id)?.routines ?? [],
      connectors: shelves.get(id)?.connectors ?? [],
      limit: 10,
    }),
  );
}

/** Where a chosen name goes and how it is written there, or nothing when none is typed any more. */
export function mention(draft: string, caret: number, chosen: string) {
  const typed = mentionQueryAt(draft, caret);
  if (!typed) return "null";
  const { name } = JSON.parse(chosen) as ComposerMention;
  const next = insertMentionToken(draft, typed.start, caret, name);
  return JSON.stringify({
    start: typed.start,
    end: draft.length - (next.draft.length - next.caret),
    words: next.draft.slice(typed.start, next.caret),
  });
}

/** The recognizer's locales to dictate in, best first: the language the person writes in, then the
 * phone's own. */
export function spokenIn(id: string, draft: string, supported: string[]) {
  const written = writtenLanguage([...recentWriting(id), draft]);
  const locales = [written, undefined].map((language) =>
    speechLocaleFor(requestedLocale(language), supported),
  );
  return JSON.stringify([...new Set(locales)].filter(Boolean));
}
