import type {
  EntryId,
  MessageBlock,
  ProductEvent,
  SessionEntryType,
  ThreadEntry,
  ThreadEntryOf,
  ThreadItem,
} from "@tangow/contracts";
import {
  CARD_STATE_TYPES,
  isLinkPreviewCard,
  isRunWork,
  ThreadEntrySchema,
} from "@tangow/contracts";
import { isRunTerminalEvent, progressMessageId, reduceLiveMessageBlocks } from "../events.js";
import { computeItemGroups, continuesImageStack, groupableItem } from "../message-grouping.js";
import type { ItemReactions } from "../message-reactions.js";
import { foldItemReactions } from "../message-reactions.js";
import type { RoutineRole } from "../routine-roles.js";
import { routineRoles } from "../routine-roles.js";
import { sameJson } from "../same-json.js";
import { isSameLocalDay, showsTimeMarker } from "../thread-time-markers.js";
import { latestActivityLabel } from "../tool-activity.js";
import type { WaitingCard } from "./project-ui.js";
import { projectThread } from "./project-ui.js";

type MessageItem = Extract<ThreadItem, { kind: "message" }>;

export type StackImage = {
  messageId: EntryId;
  artifactId: string;
  mimeType: string;
  name: string;
  ts: string;
};

/** Every image of a run of messages the image rule joins, oldest first, and the message of the newest. */
export type ImageStack = {
  images: StackImage[];
  front: { item: MessageItem; messageId: EntryId };
  /** The entry each of the stack's messages is stored as, by message id: its host, its newest and those between. */
  messageIds: Map<EntryId, EntryId>;
};

export type ThreadRow = {
  item: ThreadItem;
  firstOfGroup: boolean;
  lastOfGroup: boolean;
  reactions: ItemReactions;
  routine?: RoutineRole;
  chained?: true;
  marker?: { at: string; withTime: boolean };
  messageId?: EntryId;
  previewMessageId?: EntryId;
  /** On a failed run's or routine's line: the bot ended another run since, so nothing is left to fix. */
  settled?: true;
  /** On a failed run's line: it cut the reply on the row above, which already names the bot. */
  cutsReply?: true;
  /** On the message that opens a stack of images, which rows of the messages that join it do not draw. */
  imageStack?: ImageStack;
};

export type ThreadView = {
  rows: ThreadRow[];
  /** The tool the newest live run is on, which no row shows. */
  activityLabel: string | undefined;
  /** The viewer's newest card still waiting on an answer: the one they answer now. */
  waiting: WaitingCard | null;
  /** Every card still waiting on an answer, oldest first, the viewer's or another person's. */
  open: readonly WaitingCard[];
  rowOf: ReadonlyMap<string, EntryId>;
};

export type ProgressLayer = ReadonlyMap<
  string,
  { botId: string; ts: string; blocks: MessageBlock[] }
>;

export type ThreadViewOptions = {
  rendersNothing?: (item: ThreadItem) => boolean;
  progress?: ProgressLayer;
  /** Joins the image-only messages that follow a message with images into its row. */
  imageStacks?: boolean;
  /**
   * A run another person of a group woke: its cards show, but only that person answers them, so
   * they never become the viewer's `waiting`.
   */
  othersRun?: (runId: string) => boolean;
  /** What `ThreadEntries.endedRuns` holds. */
  endedRuns?: EndedRuns;
};

const SHOWN_NOTES: ReadonlySet<string> = new Set([
  "skill.learnt",
  "home_widget.deleted",
  "system.note",
]);

/** A run draws nothing: its reply is its bubbles, its tool activity their steps. */
export function drawsNothing(
  item: ThreadItem,
  drawsBlocks: (blocks: readonly MessageBlock[]) => boolean,
): boolean {
  switch (item.kind) {
    case "message":
      return !drawsBlocks(item.blocks);
    case "run":
      return true;
    case "effect":
      return !item.card;
    case "note":
      return !(SHOWN_NOTES.has(item.type) || (item.type === "memory.revised" && item.payload.team));
    default:
      return false;
  }
}

/**
 * The report a routine run ended on, when the run's own view has no closing message to show it: a
 * routine card run keeps its final words only on its line, which its own view leaves out. A chart
 * or a file it posted on the way is not a closing message.
 */
export function unshownRunReport(
  entries: readonly ThreadEntry[],
  runId: string,
): string | undefined {
  let report: string | undefined;
  for (const entry of entries) {
    if (entry.runId !== runId) continue;
    if (
      entry.type === "assistant.text" &&
      !entry.payload.midTurn &&
      entry.payload.blocks.some((block) => block.kind === "text" && block.text.trim())
    )
      return undefined;
    if (entry.type === "routine.finished") report = entry.payload.result.trim() || undefined;
  }
  return report;
}

export function projectThreadView(
  entries: readonly ThreadEntry[],
  options: ThreadViewOptions = {},
): ThreadView {
  const chain = onChain(entries);
  const projected = projectThread(chain, options.othersRun);
  const lastEnded = lastEndedRuns(chain, options.endedRuns);
  const drawn = applyProgressLayer(projected.items, options.progress ?? new Map()).filter(
    (item) => !options.rendersNothing?.(item),
  );
  const folded = foldItemReactions(drawn, projected.shownBy);
  const { roles, hidden } = routineRoles(folded.items);
  const items =
    hidden.size === 0 ? folded.items : folded.items.filter((item) => !hidden.has(item.id));
  const groups = computeItemGroups(items);
  const hostOf = new Map<string, EntryId>(folded.parentOf);
  const stacks = options.imageStacks
    ? stackImages(items, folded.reactions, projected.messageIds)
    : { stacks: new Map<EntryId, ImageStack>(), absorbed: new Map<EntryId, EntryId>() };
  for (const [absorbedId, hostId] of stacks.absorbed) hostOf.set(absorbedId, hostId);
  const rows: ThreadRow[] = [];
  let previous: { ts: string; line: boolean } | undefined;
  for (const [index, item] of items.entries()) {
    const above = items[index - 1];
    if (stacks.absorbed.has(item.id)) {
      previous = { ts: item.ts, line: false };
      continue;
    }
    const routine = roles.get(item.id);
    const line = routine?.kind === "failures";
    if (line) for (const id of routine.folded) hostOf.set(id, item.id);
    const lineAbove = line && previous?.line ? previous : undefined;
    const shows = lineAbove
      ? !isSameLocalDay(lineAbove.ts, item.ts)
      : showsTimeMarker(previous?.ts, item.ts);
    const messageId = projected.messageIds.get(item.id);
    const imageStack = stacks.stacks.get(item.id);
    const previewMessageId =
      projected.previewHosts.get(item.id) ?? inlinePreviewHost(item, messageId);
    rows.push({
      item,
      firstOfGroup: groups[index]?.isFirstOfGroup ?? true,
      lastOfGroup: groups[index]?.isLastOfGroup ?? true,
      reactions: folded.reactions.get((imageStack?.front.item ?? item).id) ?? [],
      ...(routine ? { routine } : {}),
      ...(shows
        ? { marker: { at: item.ts, withTime: !line } }
        : lineAbove
          ? { chained: true }
          : {}),
      ...(messageId ? { messageId } : {}),
      ...(previewMessageId ? { previewMessageId } : {}),
      ...(imageStack ? { imageStack } : {}),
      ...((line || item.kind === "failure") && settles(item, lastEnded) ? { settled: true } : {}),
      ...(item.kind === "failure" &&
      !shows &&
      above?.kind === "message" &&
      isRunReply(above, item.runId)
        ? { cutsReply: true }
        : {}),
    });
    previous = { ts: item.ts, line };
  }
  const shown = new Set<string>(rows.map((row) => row.item.id));
  const rowOf = new Map<string, EntryId>();
  for (const [entryId, itemId] of projected.shownBy) {
    let rowId = itemId;
    for (let host = hostOf.get(rowId); host !== undefined; host = hostOf.get(rowId)) rowId = host;
    if (shown.has(rowId)) rowOf.set(entryId, rowId);
  }
  return {
    rows,
    activityLabel: latestActivityLabel(options.progress ?? new Map()),
    waiting: projected.waiting,
    open: projected.open,
    rowOf,
  };
}

/** Each bot's newest run that completed or failed. A cancelled run settles nothing. */
export type EndedRuns = ReadonlyMap<string, { runId: string; seq: number }>;

function lastEndedRuns(entries: readonly ThreadEntry[], known: EndedRuns = new Map()): EndedRuns {
  const last = new Map(known);
  for (const entry of entries) {
    if (
      entry.type !== "run.recap" &&
      entry.type !== "run.finished" &&
      entry.type !== "routine.finished"
    )
      continue;
    const { status } = entry.type === "run.recap" ? entry.payload.outcome : entry.payload;
    if (status !== "cancelled" && entry.seq > (last.get(entry.botId)?.seq ?? -1))
      last.set(entry.botId, { runId: entry.runId, seq: entry.seq });
  }
  return last;
}

function settles(item: ThreadItem, lastEnded: EndedRuns): boolean {
  if (item.kind !== "failure" && item.kind !== "routine") return false;
  const last = lastEnded.get(item.botId);
  return last !== undefined && last.runId !== item.runId;
}

function isRunReply(item: MessageItem, runId: string): boolean {
  return item.role === "bot" && item.runId === runId;
}

/** The rows as the objects drawn before wherever nothing changed, so a client can skip drawing them again. */
export function keepUnchangedRows(
  previous: ReadonlyMap<string, ThreadRow>,
  rows: readonly ThreadRow[],
): ThreadRow[] {
  return rows.map((row) => {
    const kept = previous.get(row.item.id);
    if (!kept) return row;
    if (sameJson(kept, row)) return kept;
    return sameJson(kept.item, row.item) ? { ...row, item: kept.item } : row;
  });
}

/**
 * One stack per message with images, hosted by the first message of the run the image rule joins
 * (`continuesImageStack`). A message that joins one is `absorbed` into its host and draws no row.
 */
function stackImages(
  items: readonly ThreadItem[],
  reactions: ReadonlyMap<EntryId, ItemReactions>,
  messageIds: ReadonlyMap<EntryId, EntryId>,
): { stacks: Map<EntryId, ImageStack>; absorbed: Map<EntryId, EntryId> } {
  const stacks = new Map<EntryId, ImageStack>();
  const absorbed = new Map<EntryId, EntryId>();
  let open: { hostId: EntryId; stack: ImageStack } | undefined;
  for (const item of items) {
    const messageId = messageIds.get(item.id) ?? item.id;
    const images = item.kind === "message" ? imagesOf(item, messageId) : [];
    if (item.kind !== "message" || images.length === 0) {
      open = undefined;
      continue;
    }
    const previous = open?.stack.front.item;
    if (
      open &&
      previous &&
      !reactions.get(previous.id)?.length &&
      continuesImageStack(groupableItem(previous), groupableItem(item))
    ) {
      open.stack.images.push(...images);
      open.stack.front = { item, messageId };
      open.stack.messageIds.set(item.id, messageId);
      absorbed.set(item.id, open.hostId);
    } else {
      open = {
        hostId: item.id,
        stack: { images, front: { item, messageId }, messageIds: new Map([[item.id, messageId]]) },
      };
      stacks.set(item.id, open.stack);
    }
  }
  return { stacks, absorbed };
}

export function imagesOf(item: MessageItem, messageId: EntryId): StackImage[] {
  return item.blocks.flatMap((block) =>
    block.kind === "image"
      ? [
          {
            messageId,
            artifactId: block.artifactId,
            mimeType: block.mimeType,
            name: block.name,
            ts: item.ts,
          },
        ]
      : [],
  );
}

/** A card stored in the message's own blocks, not added by a `link.preview` entry. */
function inlinePreviewHost(item: ThreadItem, messageId: EntryId | undefined) {
  const inline =
    item.kind === "message" &&
    item.blocks.some((block) => block.kind === "link_preview" && isLinkPreviewCard(block));
  return inline ? messageId : undefined;
}

function onChain(entries: readonly ThreadEntry[]): ThreadEntry[] {
  let kept: ThreadEntry[] = [];
  for (const entry of byId(entries)) {
    if (entry.type === "rewind") {
      // A parent the server held back (a hidden peer run's entry) is found through its held child,
      // the first entry of the cut turn. With no held child, the page is already the chain.
      const parentAt = kept.findIndex((candidate) => candidate.id === entry.parentId);
      const cutAt =
        parentAt === -1
          ? kept.findIndex((candidate) => candidate.parentId === entry.parentId)
          : parentAt + 1;
      if (cutAt !== -1) kept = kept.slice(0, cutAt);
    } else if (entry.type === "clear") {
      kept = [];
    }
    kept.push(entry);
  }
  return kept;
}

export function mergeEntries(
  held: readonly ThreadEntry[],
  incoming: readonly ThreadEntry[],
): ThreadEntry[] {
  return byId([...held, ...incoming]);
}

export type ThreadEntries = {
  entries: ThreadEntry[];
  olderCursor: EntryId | null;
  cursor?: number;
  layer: ProgressLayer;
  /** Once a page of history took the place of the thread's end: the runs that ended after it. */
  endedRuns?: EndedRuns;
};

export function threadEntriesOf<S extends { progress: readonly ProductEvent[] }>(
  snapshot: S,
): Omit<S, "progress"> & { layer: ProgressLayer } {
  const { progress, ...held } = snapshot;
  return { ...held, layer: progress.reduce<ProgressLayer>(reduceProgressLayer, new Map()) };
}

export function applyEntryEvent<S extends ThreadEntries>(state: S, event: ProductEvent): S {
  if (state.cursor !== undefined && event.seq <= state.cursor) return state;
  const appended = appendedEntries(event);
  return {
    ...state,
    cursor: event.seq,
    entries: appended.length > 0 ? mergeEntries(state.entries, appended) : state.entries,
    layer: reduceProgressLayer(state.layer, event),
  };
}

export function withRefreshedEntries<S extends ThreadEntries>(
  prev: ThreadEntries,
  next: S,
  preserveHistory: boolean,
): S {
  if (!preserveHistory || !joinsHeld(next.entries, prev.entries)) return next;
  const firstSeq = next.entries[0]?.seq ?? Number.NEGATIVE_INFINITY;
  return {
    ...next,
    entries: mergeEntries(
      prev.entries.filter((entry) => entry.seq < firstSeq),
      next.entries,
    ),
    olderCursor: prev.olderCursor,
  };
}

function joinsHeld(page: readonly ThreadEntry[], held: readonly ThreadEntry[]): boolean {
  const oldest = page[0];
  return !oldest || oldest.parentId === null || held.some((entry) => entry.id === oldest.parentId);
}

export function withOlderEntries<S extends ThreadEntries>(
  prev: S,
  page: { entries: readonly ThreadEntry[]; olderCursor: EntryId | null },
): S {
  if (prev.olderCursor === null) return prev;
  return {
    ...prev,
    entries: mergeEntries(prev.entries, page.entries),
    olderCursor: page.olderCursor,
  };
}

/**
 * Shows the page around one entry in place of the held ones. Newer held entries stay when they carry
 * on from the page, or when they landed after `seen`, the last one held when its read began. Without
 * `seen` among them, another page took their place meanwhile and none of them belongs here.
 */
export function withEntriesAround<S extends ThreadEntries>(
  held: S,
  page: { entries: readonly ThreadEntry[]; olderCursor: EntryId | null },
  seen: ThreadEntry | undefined,
): S {
  const end = page.entries.at(-1)?.seq ?? -1;
  const newer = held.entries.filter((entry) => entry.seq > end);
  const landed = held.entries.some((entry) => entry.id === seen?.id)
    ? newer.filter((entry) => entry.seq > seen!.seq)
    : [];
  return {
    ...held,
    entries: mergeEntries(page.entries, joinsHeld(newer, page.entries) ? newer : landed),
    olderCursor: page.olderCursor,
    endedRuns: lastEndedRuns(onChain(held.entries), held.endedRuns),
  };
}

function byId(entries: readonly ThreadEntry[]): ThreadEntry[] {
  return [...new Map(entries.map((entry) => [entry.id, entry])).values()].sort(
    (a, b) => a.seq - b.seq,
  );
}

const appendedOf = new WeakMap<ProductEvent, readonly ThreadEntry[]>();

export function appendedEntries(event: ProductEvent): readonly ThreadEntry[] {
  if (event.type !== "session.entry.appended") return [];
  let entries = appendedOf.get(event);
  if (!entries) {
    entries = ThreadEntrySchema.array().safeParse(event.payload.entries).data ?? [];
    appendedOf.set(event, entries);
  }
  return entries;
}

const BOT_WORDS_TYPES = [
  "assistant.text",
  "bot.text",
  "assistant.ask",
  "assistant.choice",
  "effect.requested",
] as const;
type BotWords = ThreadEntryOf<(typeof BOT_WORDS_TYPES)[number]>;
const BOT_WORDS: ReadonlySet<string> = new Set(BOT_WORDS_TYPES);

/** What a bot said to the person in this event: a reply, a question, or a card to act on. */
export function botWordsOf(event: ProductEvent): BotWords[] {
  return appendedEntries(event).filter(
    (entry): entry is BotWords =>
      BOT_WORDS.has(entry.type) && !(entry.type === "bot.text" && entry.payload.voice),
  );
}

/** Whether a bot, or the voice speaking for it, wrote to the person: an open conversation reads it. */
export function bringsBotReply(event: ProductEvent): boolean {
  return appendedEntries(event).some((entry) => BOT_WORDS.has(entry.type));
}

export function blocksOfBotWords(entry: BotWords): readonly MessageBlock[] {
  return entry.type === "assistant.text" || entry.type === "bot.text" ? entry.payload.blocks : [];
}

export function textOfBotWords(entry: BotWords): string {
  switch (entry.type) {
    case "assistant.ask":
      return entry.payload.block.text;
    case "assistant.choice":
      return entry.payload.block.question;
    case "effect.requested":
      return entry.payload.card?.text ?? "";
    default:
      return blocksOfBotWords(entry)
        .map((block) => (block.kind === "text" ? block.text : ""))
        .filter(Boolean)
        .join("\n");
  }
}

export function reduceProgressLayer(layer: ProgressLayer, event: ProductEvent): ProgressLayer {
  if (event.type === "thread.progress") {
    if (!event.runId) return layer;
    const blocks = reduceLiveMessageBlocks(layer.get(event.runId)?.blocks ?? [], event.payload);
    return new Map(layer).set(event.runId, { botId: event.botId, ts: event.createdAt, blocks });
  }
  const ended =
    event.type === "session.entry.appended"
      ? appendedEntries(event).flatMap((entry) =>
          entry.runId && !isRunWork(entry) ? [entry.runId] : [],
        )
      : isRunTerminalEvent(event) && event.runId
        ? [event.runId]
        : [];
  if (!ended.some((runId) => layer.has(runId))) return layer;
  const next = new Map(layer);
  for (const runId of ended) next.delete(runId);
  return next;
}

export function applyProgressLayer(
  items: readonly ThreadItem[],
  layer: ProgressLayer,
): ThreadItem[] {
  const live = [...layer].flatMap(([runId, run]): ThreadItem[] =>
    run.blocks.length === 0
      ? []
      : [
          {
            kind: "message",
            role: "bot",
            id: progressMessageId(runId) as EntryId,
            ts: run.ts,
            botId: run.botId,
            runId,
            blocks: run.blocks,
            live: true,
          },
        ],
  );
  return [...items, ...live];
}

const PEER_RUN_KEPT_TYPES = new Set<SessionEntryType>([
  "assistant.ask",
  "assistant.choice",
  "effect.requested",
  "effect.edited",
  "effect.resolved",
  ...CARD_STATE_TYPES,
  "bot.message.sent",
  "bot.message.received",
]);

export function visibleEntries(
  entries: readonly ThreadEntry[],
  options: { hiddenPeerRunIds: ReadonlySet<string> },
): ThreadEntry[] {
  return entries.filter(
    (entry) =>
      !entry.runId ||
      !options.hiddenPeerRunIds.has(entry.runId) ||
      PEER_RUN_KEPT_TYPES.has(entry.type) ||
      (entry.type === "assistant.text" && entry.payload.toPerson === true),
  );
}
