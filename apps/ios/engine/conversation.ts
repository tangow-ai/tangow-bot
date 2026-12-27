import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type {
  appContract,
  MessageBlock,
  MessageReaction,
  ProductEvent,
  RunStatus,
  ThreadEntry,
  ThreadItem,
} from "@tangow/contracts";
import {
  ATTACHMENT_MAX_COUNT,
  CHOICE_DISMISSED_ANSWER_ID,
  canReactToThreadMessage,
  characterById,
  isLinkPreviewCard,
  REPLY_QUOTE_MAX_LENGTH,
} from "@tangow/contracts";
import type { ComposerMention, StackImage, ThreadRow, ThreadView } from "@tangow/core";
import {
  answersPendingQuestion,
  appendedEntries,
  applyEntryEvent,
  backgroundTaskCount,
  backgroundTasksByMessage,
  blocksToAgentHistoryText,
  botWordsOf,
  computeMessageGroups,
  drawsNothing,
  editedWaitingDraft,
  failureSinceLabel,
  groupLeadBotId,
  inferAttachmentMimeType,
  isActive,
  isAsideOnlyMessage,
  isRunTerminalEvent,
  isSecretAskBlock,
  isToolActivityBlock,
  isWorkingStatus,
  latestActivityLabel,
  latestTakeoverItemId,
  libraryPreviewText,
  linkMentionLabel,
  linkMentionsKey,
  linkMentionsOf,
  mentionChipKey,
  mergeEntries,
  messageReaction,
  narrationSegments,
  onChain,
  peerConversations,
  previewSiteInitial,
  previewSiteLabel,
  projectThreadView,
  resolveComposerSendPlan,
  runFailureError,
  runRecap,
  serializeComposerPrompt,
  sessionOriginOf,
  showsTimeMarker,
  skillInDraft,
  skillSourcesOf,
  stripPeerAddressPrefix,
  threadTimeMarkerLabel,
  unshownRunReport,
  waitingAskBlock,
  withOlderEntries,
} from "@tangow/core";
import { linkLargeImageRatio } from "@tangow/ui-tokens";
import { failureReason } from "expo-bot-activity";
import { botMessageCard } from "expo-peer-card";
import { smartReplyConversation } from "expo-smart-reply";
import {
  hasMarkdownTable,
  linkHref,
  linkifyText,
  repairMarkdownTables,
  truncateMarkdownForRender,
} from "../../../packages/chat-ui/src/markdown.js";
import { firstColumnNumbersRows } from "../../../packages/chat-ui/src/table-layout.js";
import { artifactCacheFileName, artifactShareFileName } from "../../mobile/lib/artifact-file.js";
import {
  blocksWithoutPreviewedLinkLine,
  linkCardWidth,
  linkPreviewCardOf,
  linkPreviewImageFit,
  linkPreviewLabel,
} from "../../mobile/lib/link-preview.js";
import { filterPickedAttachments } from "../../mobile/lib/pick-attachments-filter.js";
import { copyableMessageText } from "../../web/src/lib/message-text.js";
import type { ThreadState } from "../../web/src/lib/thread-events.js";
import {
  activeThreadRuns,
  reconcileRefreshedThread,
  reduceThreadState,
} from "../../web/src/lib/thread-events.js";
import { mailChanges, present, submit } from "./cards.js";
import { connectionPrompt } from "./connectors.js";
import { debugging, inspect, summary } from "./follow.js";
import { closeQuestions, questions } from "./questions.js";
import { initials, roster, waitingRows } from "./roster.js";
import { dateLocale, t } from "./text.js";
import { unwrap, wire } from "./wire.js";

type Inputs = InferContractRouterInputs<typeof appContract>["threads"];
type Snapshot = InferContractRouterOutputs<typeof appContract>["threads"]["get"];
/** A bot, or another person of a group, as their messages are signed. */
type Speaker = { id: string; name: string; avatar?: string; initials?: string; image?: string };
/** An image or a file, and its place in the cache: a folder of its own, then its shared name. */
type Artifact = {
  kind?: string | null;
  id: string;
  name: string;
  file: string;
  size?: number;
  when?: string;
};
type Card = {
  format: "compact" | "large" | "photo";
  url: string;
  site: string;
  initial: string;
  label: string;
  title?: string;
  image?: Artifact;
  /** How tall the picture is for its width. */
  ratio?: number;
  /** The picture is the site's icon, shown whole. */
  icon: boolean;
};
/** The message a reply or a reaction to a row goes to, and its words above the field. */
type Target = {
  id: string;
  text: string;
  reacts: boolean;
  /** The whole message, when the live page does not hold it and could not quote it in a reply. */
  quote?: string;
};
type RowActivity = {
  tasks?: { id: string; label: string }[];
  steps?: string;
  child?: { id?: string; name: string; badge: string; detail: string };
  peer?: { own: string; id: string; name: string; entry?: string; muted: boolean };
  report?: {
    id: string;
    title: string;
    state: string;
    time: string;
    reason?: string | null;
    session?: boolean;
  };
};
type Row = {
  edit?: { id: string; position: number; text: string; files: Artifact[] };
  swipe?: boolean;
  previewID?: string;
  id: string;
  /** `person` is another person of a group: only the signed-in one is `user`. */
  kind: "user" | "person" | "bot" | "line" | "divider" | "failure" | "unsupported";
  text: string;
  computer?: { needsYou: boolean; text: string; state: string; open?: string };
  activity?: RowActivity;
  tableSource?: string;
  copyText?: string;
  speech?: boolean;
  target?: Target;
  gap: number;
  marker?: string;
  /** The routine a report comes from. */
  title?: string;
  quote?: string;
  /** How many times a routine failed in a row, and since when. */
  count?: string;
  reactions: { emoji: string; count: number }[];
  /** In a group, who a message is from; `named` above it and `faced` beside it, once per burst. */
  speaker?: Speaker;
  named: boolean;
  faced: boolean;
  /** Oldest first: the newest is on top of the pile. */
  images?: Artifact[];
  files?: Artifact[];
  widget?: Artifact;
  routineResult?: boolean;
  prompt?:
    | (ReturnType<typeof present> & { routineBot?: string })
    | ReturnType<typeof connectionPrompt>;
  questionLine?: string;
  card?: Card;
  mentions?: string;
  /** How much of the column its images or its card may take. */
  share?: number;
};

/** What the app holds of a page, for the next change to say only what differs. */
type Drawn = { order: string; rows: Map<string, string> };
const blank = (): Drawn => ({ order: "", rows: new Map() });
type Held = Drawn & {
  clearID?: string;
  found?: ThreadState;
  state: ThreadState;
  /** The person's own reactions, by the nonce they left with: a page may not hold them yet. */
  mine: Map<string, { messageId: string; emoji: string }>;
};
const held = new Map<string, Held>();

const target = (id: string, group: boolean) => (group ? { groupId: id } : { botId: id });

export const read = (id: string, group: boolean) =>
  wire("threads/get", target(id, group) satisfies Inputs["get"]);
export const stop = (id: string, group: boolean) =>
  wire("threads/stop", target(id, group) satisfies Inputs["stop"]);

export function history(id: string, group: boolean, before: string, around: string) {
  return wire("threads/messages", {
    ...target(id, group),
    ...(around ? { around: { entryId: around } } : { before }),
  } satisfies Inputs["messages"]);
}

// Keep the subscription's cursor and progress independent of a distant search result.
export function pageOf(id: string, raw: string, around: string, before: string, pinned: boolean) {
  const page = unwrap<InferContractRouterOutputs<typeof appContract>["threads"]["messages"]>(raw);
  const thread = held.get(id)!;
  if (thread.state.threadId !== page.threadId) throw Error();
  if (!around && !pinned) {
    if (thread.state.olderCursor === before) thread.state = withOlderEntries(thread.state, page);
    return change(id);
  }
  if (around) {
    thread.found = {
      ...thread.state,
      entries: page.entries,
      olderCursor: page.olderCursor,
      layer: new Map(),
    };
  } else if (thread.found?.olderCursor === before) {
    thread.found = withOlderEntries(thread.found, page);
  }
  return changeFound(id, around);
}

/** The whole page a search result opened. */
const changeFound = (id: string, around: string) =>
  change(id, false, false, held.get(id)!.found, blank(), around);
/** What changes in the live page, and the rows of the one a search opened: it shows the same reactions. */
function changeBoth(id: string, words = false, stale = false) {
  const thread = held.get(id)!;
  const found = thread.found && rowsOf(viewOf(thread, thread.found), thread.found, thread);
  return `{"found":${JSON.stringify(found ?? null)},${change(id, words, stale).slice(1)}`;
}

export const markRead = (id: string, group: boolean) =>
  wire("threads/markRead", target(id, group) satisfies Inputs["markRead"]);

export function filterFile(
  count: number,
  proposed: string,
  type: string,
  size: number,
  now: number,
) {
  const name = proposed || `photo-${now}.jpg`;
  const result = filterPickedAttachments(count, [
    { name, size, mimeType: inferAttachmentMimeType(name, type), contentBase64: "" },
  ]);
  return JSON.stringify({
    name,
    type: result.attachments[0]?.mimeType,
    reason: result.skipped[0]
      ? result.skipped[0].reason === "unsupported type"
        ? t("unsupported type")
        : result.skipped[0].reason === "over 10 MiB"
          ? t("over 10 MiB")
          : t("max {count} attachments", { count: ATTACHMENT_MAX_COUNT })
      : size === 0
        ? t("empty file")
        : undefined,
  });
}
export const upload = (id: string, group: boolean, name: string, mimeType: string) =>
  wire("artifacts/create", { ...target(id, group), name, mimeType, contentBase64: "" });
export const uploaded = (raw: string, name: string, mimeType: string) =>
  JSON.stringify(kept({ artifactId: unwrap<{ id: string }>(raw).id, name, mimeType }));

export function outgoing(
  id: string,
  group: boolean,
  text: string,
  quote: string,
  attachments: { artifactId: string; name: string; mimeType: string; size: number }[],
) {
  const images = attachments.filter((a) => a.mimeType.startsWith("image/")).map(kept);
  const files = attachments.filter((a) => !a.mimeType.startsWith("image/")).map(kept);
  const parts: Partial<Part>[] = [];
  if (text) parts.push({ text });
  if (images.length) parts.push({ images });
  if (files.length) {
    if (!text || images.length) parts.push({ files });
    else parts[0]!.files = files;
  }
  return JSON.stringify(
    parts.map((part, index) => ({
      kind: "user",
      text: "",
      ...part,
      id: `outgoing-${id}-${index}`,
      gap: index ? 8 : 14,
      quote: index ? undefined : quote || undefined,
      named: false,
      faced: false,
      reactions: [],
      share: part.images
        ? linkCardWidth({
            windowWidth: 100,
            gutter: 0,
            avatarColumn: 0,
            mono: !group,
            byPerson: true,
          }) / 100
        : undefined,
    })),
  );
}

/** What a draft becomes when it leaves: a run of each routine it names, then its words without them.
 * Each of the `picked` names has its run at the same place in `runIds`. */
export function plan(
  draft: string,
  picked: string,
  runIds: string[],
  hasAttachments: boolean,
  skill = "",
) {
  const all = JSON.parse(picked) as ComposerMention[];
  const keys = all.map(mentionChipKey);
  const { trimmed, routineIds, mentionPayload, shouldSend } = resolveComposerSendPlan({
    text: serializeComposerPrompt(draft, skillInDraft(draft, skill ? { name: skill } : null)),
    mentions: all.filter((_, index) => keys.indexOf(keys[index]!) === index),
    hasAttachments,
  });
  const runs = routineIds.map((routineId) =>
    wire("routines/testRun", {
      routineId,
      clientNonce: `routine-mention:${runIds[keys.indexOf(`routine:${routineId}`)]}:${routineId}`,
    } satisfies InferContractRouterInputs<typeof appContract>["routines"]["testRun"]),
  );
  return `{"text":${JSON.stringify(trimmed)},"mentions":${JSON.stringify(JSON.stringify(mentionPayload))},"sends":${shouldSend},"runs":[${runs}]}`;
}

export function rewind(id: string, group: boolean, messageId: string) {
  return wire("threads/rewind", { ...target(id, group), messageId } satisfies Inputs["rewind"]);
}

function replacement(thread: Held, edit: string) {
  const { row, fields } = JSON.parse(edit);
  const view = viewOf(thread, thread.state);
  return editedWaitingDraft(view, (id) => {
    const draft = waitingAskBlock(view)?.draft;
    if (id !== row || !draft) return;
    // An unfinished address must not drop edits to the other lines.
    return mailChanges(draft, fields) ?? { text: fields.text, subject: fields.subject };
  })?.draft;
}

export const send = (
  id: string,
  group: boolean,
  text: string,
  clientNonce: string,
  replyToMessageId: string,
  replyQuote: string,
  picked: string,
  artifactIds: string[],
  removed = false,
  edit = "",
) => {
  const thread = held.get(id);
  const draft = edit && thread ? replacement(thread, edit) : undefined;
  const mentions = JSON.parse(picked) as NonNullable<Inputs["send"]["mentions"]>;
  return wire("threads/send", {
    ...target(id, group),
    text,
    clientNonce,
    ...(draft && { draft }),
    ...(removed && { linkPreview: false as const }),
    ...(mentions.length > 0 && { mentions }),
    ...(artifactIds.length > 0 && { artifactIds }),
    ...(replyToMessageId && { replyToMessageId }),
    ...(replyQuote && { replyQuote }),
  } satisfies Inputs["send"]);
};

export const reaction = (
  id: string,
  group: boolean,
  messageId: string,
  emoji: MessageReaction,
  clientNonce: string,
) =>
  wire("threads/react", {
    ...target(id, group),
    messageId,
    reaction: emoji,
    clientNonce,
  } satisfies Inputs["react"]);
/** Shows a reaction before the server takes it, or without an `emoji` takes back a refused one. */
export function react(id: string, clientNonce: string, messageId: string, emoji: string) {
  const thread = held.get(id)!;
  if (emoji) thread.mine.set(clientNonce, { messageId, emoji });
  else thread.mine.delete(clientNonce);
  return changeBoth(id);
}
export const subscribe = (id: string, group: boolean) =>
  wire("threads/subscribe", {
    ...target(id, group),
    cursor: held.get(id)?.state.cursor ?? -1,
  } satisfies Inputs["subscribe"]);

export const artifact = (id: string, group: boolean, artifactId: string) =>
  wire("artifacts/get", {
    ...target(id, group),
    artifactId,
  } satisfies InferContractRouterInputs<typeof appContract>["artifacts"]["get"]);

/** Takes a snapshot in, and returns what it changes, or the `whole` page to who holds none of it. */
export function open(id: string, raw: string, whole: boolean) {
  const page = unwrap<Snapshot>(raw);
  const before = held.get(id);
  const { snapshot } = reconcileRefreshedThread(before?.state ?? null, page, null, true);
  // Either page may know people and bots the other only numbers; the newer one words them.
  const earlier = before?.state.threadId === page.threadId ? before.state : undefined;
  const state = {
    ...snapshot,
    people: known(({ userId }) => userId, snapshot.people, page.people, earlier?.people),
    authorBots: known(
      ({ botId }) => botId,
      snapshot.authorBots,
      page.authorBots,
      earlier?.authorBots,
    ),
  };
  const drawn = !whole && before?.state.threadId === page.threadId && before;
  const clearID =
    page.cursor >= (before?.state.cursor ?? 0)
      ? page.entries.findLast((entry) => entry.type === "clear" && !entry.payload.edit)?.id
      : undefined;
  held.set(id, {
    ...blank(),
    mine: before?.mine ?? new Map(),
    ...drawn,
    state,
    clearID: clearID ?? before?.clearID,
  });
  return changeBoth(id);
}

/** One of each, as the first list that has it says. */
function known<T>(id: (one: T) => string, ...lists: (readonly T[] | undefined)[]): T[] {
  const all = new Map<string, T>();
  for (const one of lists.flatMap((list) => list ?? []))
    if (!all.has(id(one))) all.set(id(one), one);
  return [...all.values()];
}

/** What a new roster changes in a conversation already read. */
export const again = (id: string) => (held.has(id) ? change(id) : "null");

/** The address a link may open: web, mail and phone only. */
export const address = (link: string) => JSON.stringify(linkHref(link) ?? null);
export function inlineLink(raw: string, href: string, authorText: string) {
  const block = linkMentionsOf({ role: "bot", blocks: JSON.parse(raw) })?.find(href);
  return JSON.stringify(
    block
      ? {
          label: linkMentionLabel({ href, authorText, block }),
          icon:
            block.icon &&
            kept({ artifactId: block.icon.artifactId, name: "", mimeType: "image/webp" }),
        }
      : null,
  );
}
/** Plain words cut around the web addresses in them. */
export const segments = (text: string) => JSON.stringify(linkifyText(text));

/** Takes the stream's frames in; one that is not an event of this conversation is skipped. */
export function events(id: string, frames: string[]) {
  const thread = held.get(id);
  if (!thread) throw Error("Unknown conversation");
  let words = false;
  let stale = false;
  let both = false;
  for (const frame of frames) {
    const event = eventOf(frame);
    if (event?.threadId !== thread.state.threadId || event.seq <= thread.state.cursor) continue;
    thread.state = after(thread.state, event);
    const clear = appendedEntries(event).findLast(
      (entry) => entry.type === "clear" && !entry.payload.edit,
    );
    if (clear) thread.clearID = clear.id;
    words ||= botWordsOf(event).length > 0 || othersIn(event).length > 0;
    stale ||= isRunTerminalEvent(event) || leavesUnknown(thread.state, event);
    both ||=
      event.type === "thread.background_tasks" ||
      appendedEntries(event).some((entry) => reactedTo(entry));
  }
  return both ? changeBoth(id, words, stale) : change(id, words, stale);
}

function eventOf(frame: string): ProductEvent | undefined {
  try {
    const event = JSON.parse(frame)?.json;
    return typeof event?.seq === "number" && typeof event.type === "string" ? event : undefined;
  } catch {
    return undefined;
  }
}

function after(state: ThreadState, event: ProductEvent): ThreadState {
  if (event.type === "thread.background_tasks") return reduceThreadState(state, event) ?? state;
  const next = applyEntryEvent(state, event);
  if (event.type === "thread.progress" || appendedEntries(event).length > 0) return next;
  const { run, activeRuns } = reduceThreadState(state, event) ?? state;
  // A run that ended stays until the next one, for the header to react to.
  const ended = isRunTerminalEvent(event) && state.run?.id === event.runId ? state.run : null;
  const status = event.type.slice("run.".length) as RunStatus;
  return { ...next, run: run ?? (ended && { ...ended, status }), activeRuns };
}

/** The other people who wrote. */
function othersIn(event: ProductEvent) {
  return appendedEntries(event).flatMap((entry) => {
    const id = entry.type === "user.message" && entry.payload.authorId;
    return id && id !== roster.viewer ? [id] : [];
  });
}

/** Whether an event of a group left out what its page says: whose run it is, or who wrote. */
function leavesUnknown(state: ThreadState, event: ProductEvent) {
  if (!state.groupId) return false;
  return (
    (event.type === "run.started" && !owner(state, event.runId)) ||
    appendedEntries(event).some(
      (entry) => entry.type === "assistant.ask" && !owner(state, entry.runId),
    ) ||
    othersIn(event).some((id) => !state.people?.some(({ userId }) => userId === id)) ||
    botWordsOf(event).some(({ botId }) => !botOf(botId, state))
  );
}

const owner = (state: ThreadState, runId?: string) =>
  activeThreadRuns(state).find(({ id }) => id === runId)?.userId;

/** A group's bots. The list hears of a change before the page does, except when it was read earlier. */
const membersOf = ({ groupId, members }: ThreadState) =>
  known(({ botId }) => botId, roster.groups.get(groupId ?? "")?.members, members);

function botOf(id: string | undefined, state: ThreadState) {
  return (
    membersOf(state).find((bot) => bot.botId === id) ??
    roster.bots.get(id ?? "") ??
    state.authorBots?.find((bot) => bot.botId === id)
  );
}

export const botSpeaker = (bot: {
  botId: string;
  name: string;
  avatarCharacter: string | null;
}): Speaker => ({
  id: bot.botId,
  name: bot.name,
  avatar: characterById(bot.avatarCharacter).id,
});

/** Who a group's message is from; none for the signed-in person's, or in a direct chat. */
function speakerOf(item: ThreadItem, state: ThreadState): Speaker | undefined {
  if (!state.groupId) return undefined;
  const group = roster.groups.get(state.groupId);
  if (item.kind === "message" && item.role === "user") {
    // An older server does not say who made a group, but lists them first.
    const id = item.authorId ?? group?.creatorId ?? group?.people?.[0]?.userId;
    if (!id || !roster.viewer || id === roster.viewer) return undefined;
    const person = state.people?.find(({ userId }) => userId === id);
    const name = person?.name ?? "";
    return { id, name, initials: initials(name), image: person?.image ?? undefined };
  }
  if (item.kind !== "message" && item.kind !== "routine" && item.kind !== "effect")
    return undefined;
  const { name, avatarCharacter } = botOf(item.botId, state) ?? {
    name: group?.name ?? t("Bot"),
    avatarCharacter: null,
  };
  return botSpeaker({ botId: item.botId ?? "", name, avatarCharacter });
}

const nonceOf = (entry: ThreadEntry) =>
  entry.type === "user.message" ? entry.payload.clientNonce : undefined;

/** The message an entry reacts to. */
const reactedTo = ({ type, payload }: ThreadEntry) =>
  type === "user.message" &&
  messageReaction({
    role: "user",
    blocks: payload.blocks,
    replyToMessageId: payload.replyTo?.entryId,
  })
    ? payload.replyTo?.entryId
    : undefined;

/** A page's entries with the reactions to its messages it does not hold: those the live page heard
 * of, then the person's own. One to a message elsewhere would read as a message. */
function reacted({ mine, state: live }: Held, page: ThreadState): ThreadEntry[] {
  const shown = new Set<string | undefined>(onChain(page.entries).map(({ id }) => id));
  const heard = page === live ? [] : live.entries;
  const entries = mergeEntries(
    page.entries,
    heard.filter((entry) => shown.has(reactedTo(entry))),
  );
  const said = new Set(entries.map(nonceOf));
  const last = entries.at(-1);
  const added = [...mine]
    .filter(([nonce, { messageId }]) => shown.has(messageId) && !said.has(nonce))
    .map(([clientNonce, { messageId, emoji }], index) => ({
      id: clientNonce,
      seq: (last?.seq ?? 0) + index + 1,
      parentId: null,
      ts: last?.ts ?? "",
      type: "user.message",
      payload: {
        blocks: [{ kind: "text", text: emoji }],
        replyTo: { entryId: messageId },
        clientNonce,
        source: "app",
      },
    }));
  return [...entries, ...(added as ThreadEntry[])];
}

/** What was last written to the bot or the group, in words. */
export function recentWriting(id: string) {
  const thread = held.get(id);
  if (!thread) return [];
  return viewOf(thread, thread.state)
    .rows.flatMap(({ item }) =>
      item.kind === "message" && item.role === "user"
        ? [item.blocks.map(wordsOf).filter(Boolean).join("\n")]
        : [],
    )
    .slice(-8);
}

function viewOf(thread: Held, state: ThreadState) {
  const others = new Set(
    activeThreadRuns(state).flatMap(({ id, userId }) =>
      userId && roster.viewer && userId !== roster.viewer ? [id] : [],
    ),
  );
  return projectThreadView(reacted(thread, state), {
    progress: state.layer,
    imageStacks: true,
    othersRun: (id) => others.has(id),
    rendersNothing: (item) => drawsNothing(item, (blocks) => visible(blocks).length > 0),
  });
}

function change(
  id: string,
  words = false,
  stale = false,
  state = held.get(id)!.state,
  drawn: Drawn = held.get(id)!,
  around = "",
) {
  const thread = held.get(id)!;
  const { run, layer } = state;
  const members = membersOf(state);
  const runs = activeThreadRuns(state);
  const view = viewOf(thread, state);
  const projected = rowsOf(view, state, thread);
  // Another page says nothing of the questions waiting on the live one.
  if (state === thread.state)
    closeQuestions(
      id,
      new Set(projected.flatMap((r) => (r.prompt?.kind === "question" ? [r.prompt.key] : []))),
    );
  const rows = new Map(projected.map((row) => [row.id, JSON.stringify(row)]));
  const order = JSON.stringify([...rows.keys()]);
  const changed = [...rows].filter(([id, row]) => drawn.rows.get(id) !== row);
  const sameOrder = order === drawn.order;
  drawn.rows = rows;
  drawn.order = order;
  const works = (run: (typeof runs)[number]) =>
    isWorkingStatus(run.status) && run.id !== view.waiting?.runId;
  const atWork = state.groupId ? runs.filter(works) : [];
  const workers = [...new Set(atWork.map(({ botId }) => botId))]
    .flatMap((id) => members.find(({ botId }) => botId === id) ?? [])
    .map(botSpeaker);
  const working = state.groupId ? workers.length > 0 : !!run && works(run);
  // A group's line names one bot's tool or none: several would mislabel it, and so would the tool
  // of a bot that waits or has no name yet.
  const own = atWork.filter(({ botId }) => workers.length === 1 && botId === workers[0]?.id);
  const activity = state.groupId
    ? latestActivityLabel(new Map([...layer].filter(([id]) => own.some((run) => run.id === id))))
    : view.activityLabel;
  const silent = !view.rows.some(({ item }) => item.kind === "message" && isLive(item));
  const lead = state.groupId
    ? groupLeadBotId(
        members.map(({ botId }) => ({ id: botId })),
        roster.groups.get(state.groupId)?.leadBotId,
      )
    : id;
  const error =
    run?.status === "failed" && runFailureError({ type: "run.failed", payload: { ...run } });
  return `{"order":${sameOrder ? "null" : order},"rows":[${changed.map(([, row]) => row)}],${JSON.stringify(
    {
      clearID: thread.clearID,
      taskCount: (!state.groupId && state.backgroundTasks?.length) || undefined,
      ring:
        !state.groupId && state.backgroundTasks?.length
          ? backgroundTaskCount(state.backgroundTasks.length)
          : undefined,
      rowCount: view.rows.length,
      context: smartReplyConversation(
        view.rows.map((row) =>
          row.item.kind === "message" && row.item.blocks.some(isSecretAskBlock)
            ? { ...row, item: { ...row.item, blocks: [] } }
            : row,
        ),
        {
          threadId: state.threadId,
          viewerUserId: roster.viewer,
          viewerName: roster.name,
          creatorId: state.groupId ? roster.groups.get(state.groupId)?.creatorId : undefined,
          botName: (key) =>
            members.find((m) => m.botId === key)?.name ?? roster.bots.get(key)?.name,
          personName: (key) => state.people?.find((p) => p.userId === key)?.name,
        },
      ),
      focus: view.rowOf.get(around),
      older: state.olderCursor,
      stoppable: state.groupId
        ? runs.some((r) => isActive(r.status))
        : !!run && isActive(run.status),
      working,
      typing: working && (!!state.groupId || silent),
      workers,
      activity,
      answering: !!lead && answersPendingQuestion(view, lead, runs),
      asker: state.groupId && botOf(lead, state)?.name,
      status: run?.status,
      failure: error ? { run: run?.id, text: error } : undefined,
      words,
      stale,
    },
  ).slice(1)}`;
}

function isLive(item: Extract<ThreadItem, { kind: "message" }>) {
  return item.role === "bot" && item.live === true;
}

function visible(blocks: readonly MessageBlock[]) {
  return blocks.filter(
    (block) =>
      (!isToolActivityBlock(block) || (debugging && block.kind === "steps")) &&
      !(block.kind === "choice" && block.answerId === CHOICE_DISMISSED_ANSWER_ID) &&
      block.kind !== "reasoning" &&
      block.kind !== "link_mention" &&
      !(block.kind === "link_preview" && !isLinkPreviewCard(block)) &&
      !((block.kind === "text" || block.kind === "progress") && !block.text.trim()),
  );
}

/** What a block says in words; the rest of it opens in Tangow, and all of a request for a secret. */
function wordsOf(block: MessageBlock): string {
  if (isSecretAskBlock(block)) return "";
  if (block.kind === "text" || block.kind === "progress" || block.kind === "ask") return block.text;
  return block.kind === "choice" ? block.question : "";
}

const drawnWhole = new Set<MessageBlock["kind"]>([
  "steps",
  "app_connect",
  "text",
  "progress",
  "skill_source",
  "image",
  "file",
  "link_preview",
]);

export const kept = ({
  artifactId: id,
  name,
  mimeType,
  size,
  ts,
  withTime = false,
}: Pick<StackImage, "artifactId" | "name" | "mimeType"> & {
  size?: number;
  ts?: string;
  withTime?: boolean;
}): Artifact => ({
  id,
  name,
  kind: libraryPreviewText({ name, mimeType }),
  file: `${artifactCacheFileName(id, mimeType)}/${artifactShareFileName(name, id, mimeType)}`,
  size,
  when: ts && markerText({ at: ts, withTime }),
});

function cardOf(preview: NonNullable<ReturnType<typeof linkPreviewCardOf>>): Card {
  const { format, url, title, image } = preview;
  return {
    format,
    url,
    title,
    site: previewSiteLabel(url),
    initial: previewSiteInitial(url),
    label: linkPreviewLabel(preview),
    image: image && kept({ ...image, name: "", mimeType: "image/webp" }),
    ratio: format === "large" ? 1 / linkLargeImageRatio : image && image.height / image.width,
    icon: linkPreviewImageFit(preview).resizeMode === "contain",
  };
}

type Part = Pick<Row, "kind" | "text"> &
  Partial<Row> &
  RowActivity & { trace?: Extract<MessageBlock, { kind: "steps" }> };

function partsOf(row: ThreadRow, view: ThreadView, state: ThreadState): Part[] {
  const { item, routine } = row;
  const block =
    item.kind === "message" && item.role === "bot"
      ? visible(item.blocks).find((b) => b.kind === "ask" || b.kind === "choice")
      : item.kind === "effect"
        ? item.card
        : undefined;
  const apps: Part[] =
    item.kind === "message" && item.role === "bot"
      ? item.blocks.flatMap((b) =>
          b.kind === "app_connect"
            ? [{ kind: "bot" as const, text: "", prompt: connectionPrompt(b, item.id, item.botId) }]
            : [],
        )
      : [];
  const widgets: Part[] =
    item.kind === "message"
      ? visible(item.blocks).flatMap((b) =>
          b.kind === "widget"
            ? [
                {
                  kind: item.role,
                  text: "",
                  widget: kept({ artifactId: b.artifactId, name: b.title, mimeType: "text/html" }),
                },
              ]
            : [],
        )
      : [];
  if (block) {
    const extra: Part[] =
      item.kind === "message" &&
      visible(item.blocks).some(
        (other) => other !== block && other.kind !== "widget" && !drawnWhole.has(other.kind),
      )
        ? [notice]
        : [];
    const waiting = view.waiting;
    const owned =
      !state.groupId || (!!roster.viewer && owner(state, waiting?.runId) === roster.viewer);
    const prompt = present(block, item.id, owned ? waiting : null, !!state.groupId);
    extra.push(...widgets, ...apps);
    if (!prompt) return [notice, ...widgets, ...apps];
    if ("line" in prompt)
      return [
        { ...line(prompt.line), questionLine: prompt.inactive ? "stop.circle" : "checkmark" },
        ...extra,
        ...(prompt.bubble ? [{ kind: "user" as const, text: prompt.bubble }] : []),
      ];
    return [
      {
        kind: "bot",
        text: "",
        prompt: {
          ...prompt,
          routineBot:
            "botId" in item && item.botId && roster.bots.get(item.botId)?.isOwner !== false
              ? item.botId
              : undefined,
        },
      },
      ...extra,
    ];
  }
  switch (item.kind) {
    case "message": {
      const blocks = visible(item.blocks);
      const card = blocks.find((b) => b.kind === "routine_run");
      if (card && item.role === "bot") {
        const failed = card.state === "failed";
        const text = runRecap([{ id: item.id, blocks: [card] }]).text;
        const title = card.routineName;
        const report =
          item.runId && card.state !== "running" && card.state !== "queued"
            ? { id: item.runId, title, state: card.state, time: card.endedAt ?? item.ts }
            : undefined;
        return [
          failed
            ? { kind: "failure", text: title, report }
            : {
                kind: "bot",
                text: markdown(text ?? title),
                title: text ? title : undefined,
                routineResult: true,
                report,
              },
        ];
      }
      const child = blocks.find((b) => b.kind === "child_bot");
      if (child) {
        const archived = child.status === "archived",
          deleted = child.status === "deleted";
        return [
          {
            kind: "bot",
            text: "",
            child: {
              id: archived || deleted ? undefined : child.botId,
              name: child.name || t("Bot"),
              badge: archived ? t("archived") : deleted ? t("deleted") : t("bot"),
              detail: archived
                ? t("Archived. Chat, memory, and files kept.")
                : deleted
                  ? t("Removed with chat, computer, and memory.")
                  : child.title || t("Opened its thread."),
            },
          },
          ...skillSourcesOf(blocks).map(({ name, change }) => line(skillText(name, change))),
        ];
      }
      if (isAsideOnlyMessage(blocks)) return blocks.map((block) => line(asideText(block, state)));
      const quote = item.role === "user" ? quoteOf(item, view) : undefined;
      const preview = linkPreviewCardOf(item);
      const mentions = item.blocks.some((b) => b.kind === "link_mention")
        ? linkMentionsKey(item)
        : undefined;
      // The card shows the link: its own line goes, and the bubble with it when nothing else is said.
      const said = preview ? blocksWithoutPreviewedLinkLine(item.blocks, preview.url) : item.blocks;
      const parts: Part[] = narrationSegments(
        said,
        (block) => (visible([block]).length ? wordsOf(block) || undefined : undefined),
        debugging,
      ).flatMap((part): Part[] => {
        if (part.kind === "steps") {
          const steps = summary(part.block);
          return steps ? [{ kind: "line", text: "", steps, trace: part.block }] : [];
        }
        const text = part.blocks.join("\n");
        return [
          {
            kind: item.role,
            text: item.role === "bot" ? markdown(text) : text,
            mentions,
            tableSource: item.role === "bot" && text.length > 60_000 ? text : undefined,
          },
        ];
      });
      const add = (part: Partial<Part>) => parts.push({ kind: item.role, text: "", ...part });
      const files = blocks.flatMap((block) => (block.kind === "file" ? [kept(block)] : []));
      if (row.imageStack) add({ images: row.imageStack.images.map(kept) });
      // Files share the bubble of the words, unless images come between them.
      if (files.length > 0 && (row.imageStack || parts.length === 0 || parts.at(-1)?.steps))
        add({ files });
      else if (files.length > 0) parts[parts.length - 1]!.files = files;
      parts.push(...widgets);
      if (blocks.some((block) => block.kind !== "widget" && !drawnWhole.has(block.kind)))
        parts.push(notice);
      if (preview) add({ card: cardOf(preview) });
      if (parts[0] && parts[0] !== notice) parts[0].quote = quote;
      const skills = skillSourcesOf(blocks).map(({ name, change }) =>
        line(skillText(name, change)),
      );
      return [...parts, ...skills, ...apps];
    }
    case "effect":
      return [notice];
    case "routine": {
      if (routine?.kind === "message")
        return [
          {
            kind: "bot",
            text: markdown(routine.text),
            mentions: item.links?.length
              ? linkMentionsKey({ role: "bot", blocks: item.links })
              : undefined,
            tableSource: routine.text.length > 60_000 ? routine.text : undefined,
            routineResult: true,
            title: item.name,
          },
        ];
      if (routine?.kind !== "failures") return [];
      const { count, since } = routine;
      return [
        {
          kind: "failure",
          text: item.name,
          count:
            count > 1
              ? t("{count} failures since {time}", {
                  count,
                  time: failureSinceLabel(since, item.ts, dateLocale()),
                })
              : undefined,
        },
      ];
    }
    case "divider":
      return [{ kind: "divider", text: dividers()[item.reason] }];
    case "handoff":
      return [line(asideText(item, state))];
    case "botMessage": {
      const card = botMessageCard(item);
      const peer = card.peerThread?.params;
      return [
        {
          ...line(card.label),
          peer: peer
            ? {
                own: item.direction === "sent" ? item.botId : (membersOf(state)[0]?.botId ?? ""),
                id: peer.botId,
                name: peer.name,
                entry: peer.messageId,
                muted: card.muted,
              }
            : undefined,
        },
      ];
    }
    case "note":
      if (item.type === "system.note") return [line(item.payload.text)];
      if (item.type === "memory.revised") return [line(t("Saved for the team"))];
      if (item.type === "skill.learnt")
        return [line(skillText(item.payload.name, item.payload.change))];
      return [];
    default:
      return [];
  }
}

const notice: Part = {
  kind: "unsupported",
  get text() {
    return t("Open Tangow to see this");
  },
};
const dividers = () => ({
  compaction: t("Earlier messages summarized"),
  rewind: t("Message edited"),
  clear: t("Conversation cleared"),
});
const line = (text: string): Part => ({ kind: "line", text });
const markdown = (text: string) => repairMarkdownTables(truncateMarkdownForRender(text, 60_000));

const skillText = (name: string, change: string) =>
  change === "learned"
    ? t("Skill learned · {name}", { name })
    : change === "updated"
      ? t("Skill updated · {name}", { name })
      : t("Skill deleted · {name}", { name });

function asideText(
  block: MessageBlock | Extract<ThreadItem, { kind: "handoff" }>,
  { members }: ThreadState,
) {
  if (block.kind === "handoff") {
    const [from, to] = [block.fromBotId, block.toBotId].map(
      (id) => members?.find(({ botId }) => botId === id)?.name ?? t("bot"),
    );
    return [t("{from} messaged {to}", { from: from!, to: to! }), block.text]
      .filter(Boolean)
      .join(" · ");
  }
  if (block.kind === "channel_message") return `${block.fromLabel}: ${block.text}`;
  return "text" in block ? (block.text ?? "") : "";
}

function quoteOf(
  { replyTo }: Extract<ThreadItem, { kind: "message"; role: "user" }>,
  view: ThreadView,
) {
  if (!replyTo) return undefined;
  if (replyTo.quote) return `“${replyTo.quote}”`;
  const row = view.rows.find(({ item }) => item.id === view.rowOf.get(replyTo.entryId));
  // The messages that join another's pile hold only images.
  const { front, messageIds } = row?.imageStack ?? {};
  const joined = [...(messageIds?.values() ?? [])].indexOf(replyTo.entryId) > 0;
  return row && previewOf(joined && front ? { item: front.item } : row);
}

/** A message in a few words: quoted by its replies, and above the field while one is written. */
function previewOf({ item, routine }: Pick<ThreadRow, "item" | "routine">) {
  if (routine?.kind === "message") return routine.text;
  if (item.kind !== "message") return undefined;
  const blocks = visible(item.blocks);
  const attached = blocks.some(({ kind }) => kind === "image" || kind === "file");
  return (
    blocks.map(wordsOf).filter(Boolean).join("\n") || (attached ? t("Attachment") : t("Message"))
  );
}

/** Images act on the newest of their pile, as in Expo; the rest of a row on its own message. */
function targetOf(row: ThreadRow, part: Part, live: ReadonlySet<string>): Target | undefined {
  const front = part.images && row.imageStack?.front;
  const { item, messageId, routine } = front ? { ...front, routine: undefined } : row;
  const text = previewOf({ item, routine });
  if (
    (part.kind === "line" && !part.questionLine) ||
    text === undefined ||
    (item.kind === "message" && isLive(item))
  )
    return undefined;
  const id = messageId ?? item.id;
  // The bot reads a quote instead of the message, so it must be all the bot would have read.
  const words = text.trim();
  const whole =
    item.kind !== "message" ||
    blocksToAgentHistoryText(visible(item.blocks).filter((b) => b.kind !== "steps")).trim() ===
      words;
  const quotable = whole && words.length <= REPLY_QUOTE_MAX_LENGTH && !live.has(id);
  return {
    id,
    quote: quotable ? words : undefined,
    // Whole characters: Swift refuses half an emoji, and the page with it.
    text: [...text.slice(0, 1000)].slice(0, 400).join(""),
    reacts: item.kind !== "message" || canReactToThreadMessage(item),
  };
}

// Expo's blockText lives in the networking module. Keep speech separate from clipboard text.
function spokenBlock(block: MessageBlock) {
  if (isSecretAskBlock(block) || block.kind === "reasoning") return "";
  switch (block.kind) {
    case "channel_message":
      return copyableMessageText({ blocks: [block] });
    case "child_bot": {
      const status =
        block.status === "archived"
          ? t("archived")
          : block.status === "deleted"
            ? t("deleted")
            : t("Bot");
      return `${status} ${block.name ?? ""}`;
    }
    case "widget":
      return `[widget: ${block.title}]`;
    case "image":
      return `[image: ${block.name ?? "attachment"}]`;
    case "file":
      return `[file: ${block.name ?? "attachment"}${block.size ? ` (${block.size} bytes)` : ""}]`;
    case "steps":
      return "";
    default:
      return "text" in block ? block.text : "state" in block ? block.state : "";
  }
}

type Reading = {
  trace?: Part["trace"];
  speech?: () => { text: string; botId?: string };
  source?: string;
};
const readings = new WeakMap<ThreadState, Map<string, Reading>>();
export function reading(id: string, row: string, pinned: boolean, table: boolean) {
  const thread = held.get(id);
  const state = transcripts.get(id) ?? (pinned ? thread?.found : thread?.state);
  const item = state && readings.get(state)?.get(row);
  return JSON.stringify(
    table ? (item?.source ? repairMarkdownTables(item.source) : null) : (item?.speech?.() ?? null),
  );
}

export function stepDetail(id: string, row: string, pinned: boolean, index: number) {
  const thread = held.get(id);
  const state = transcripts.get(id) ?? (pinned ? thread?.found : thread?.state);
  return inspect(state ? readings.get(state)?.get(row)?.trace : undefined, index);
}
export function redraw(id: string) {
  return held.has(id) ? changeBoth(id) : "null";
}
function rowsOf(view: ThreadView, state: ThreadState, thread: Held): Row[] {
  const tasks =
    !state.groupId && thread.state.backgroundTasks?.length
      ? backgroundTasksByMessage(
          thread.state.backgroundTasks,
          view.rows.flatMap((r) => (r.item.kind === "message" ? [r.item] : [])),
        )
      : undefined;
  const items = view.rows.map((row) => row.item);
  const runs = activeThreadRuns(thread.state);
  const mine = latestTakeoverItemId(
    items,
    runs.filter((run) => !run.userId || !roster.viewer || run.userId === roster.viewer),
  );
  const others = new Map<string, string>();
  for (const run of runs) {
    if (!run.userId || !roster.viewer || run.userId === roster.viewer) continue;
    const id = latestTakeoverItemId(items, [run]);
    if (id)
      others.set(
        id,
        state.people?.find((p) => p.userId === run.userId)?.name ??
          (state.groupId &&
            roster.groups.get(state.groupId)?.people?.find((p) => p.userId === run.userId)?.name) ??
          "",
      );
  }
  const detail = new Map<string, Reading>();
  readings.set(state, detail);
  const live = new Set<string>(thread.state.entries.map(({ id }) => id));
  let aside = false;
  const shared = state.groupId && (roster.groups.get(state.groupId)?.people?.length ?? 0) > 1;
  return view.rows.flatMap((row, position) => {
    const item = row.item;
    const card =
      item.kind === "message" &&
      item.role === "bot" &&
      item.blocks.find((b) => b.kind === "computer");
    const waitingOn = others.get(item.id);
    const parts: Part[] =
      card && item.kind === "message" && item.role === "bot"
        ? [
            {
              kind: "bot",
              text: "",
              computer: {
                text: card.text,
                needsYou: card.state === "Needs you" && waitingOn === undefined,
                state:
                  waitingOn === undefined
                    ? card.state
                    : t("Waiting for {name}", { name: waitingOn }),
                open: mine === item.id && waitingOn === undefined ? item.botId : undefined,
              },
            },
          ]
        : partsOf(row, view, state);
    const speaker = speakerOf(row.item, state);
    const copyText =
      row.item.kind === "message"
        ? copyableMessageText({
            blocks: row.item.blocks.filter((block) => !isSecretAskBlock(block)),
          }) || undefined
        : row.routine?.kind === "message"
          ? row.routine.text
          : undefined;
    const message = row.item.kind === "message" ? row.item : undefined;
    const routine = row.routine;
    const speech =
      message?.role === "bot" && message.blocks.some((b) => spokenBlock(b)?.trim())
        ? () => ({
            text: message.blocks.map(spokenBlock).filter(Boolean).join("\n"),
            botId: message.botId || state.members?.[0]?.botId || undefined,
          })
        : routine?.kind === "message" && routine.text.trim() && row.item.kind === "routine"
          ? () => ({
              text: routine.text,
              botId: "botId" in row.item ? row.item.botId || undefined : undefined,
            })
          : undefined;
    const edit =
      state === thread.state && message?.role === "user" && !speaker && !shared
        ? {
            id: message.id,
            position,
            text: message.blocks
              .flatMap((b) => (b.kind === "text" && b.text ? [b.text] : []))
              .join("\n"),
            files: message.blocks.flatMap((b) =>
              b.kind === "image" || b.kind === "file" ? [kept(b)] : [],
            ),
          }
        : undefined;
    const swipe =
      !!row.messageId &&
      message?.role === "bot" &&
      message.blocks.length > 0 &&
      !message.blocks.some(
        (b) =>
          [
            "ask",
            "choice",
            "channel_message",
            "computer",
            "meta",
            "child_bot",
            "image",
            "file",
            "widget",
          ].includes(b.kind) ||
          (b.kind === "text" && hasMarkdownTable(b.text)),
      );
    const signed = (part?: Part) =>
      speaker &&
      !!part &&
      !(part.kind === "user" && parts[0]?.kind === "line") &&
      part.kind !== "line" &&
      part.kind !== "failure";
    const firstSigned = parts.findIndex(signed);
    const last = parts.findLastIndex(signed);
    const reactedPart = parts.findLastIndex((p) => !p.steps);
    const origin = sessionOriginOf(row.item);
    const isAside = parts.length > 0 && parts.every((part) => part.kind === "line");
    const joined = (aside && isAside) || row.chained;
    aside = isAside;
    return parts.map((part, index): Row => {
      const first = index === 0;
      const id = first ? row.item.id : `${row.item.id}:${index}`;
      const { tableSource, trace, child, steps, peer, report: legacyReport, ...shown } = part;
      if (speech || tableSource || trace) detail.set(id, { speech, trace, source: tableSource });
      const faced = row.lastOfGroup && index === last;
      const gap = row.marker ? 14 : joined ? 0 : row.firstOfGroup ? 14 : 3;
      const running =
        index === parts.length - 1
          ? tasks?.get(row.item.id)?.map((task) => ({
              id: task.runId,
              label: `${task.label ?? t("Message")} · ${t("Running")}`,
            }))
          : undefined;
      const report =
        row.item.kind === "routine"
          ? {
              id: row.item.runId,
              title: row.item.name,
              state: part.kind === "failure" ? "failed" : "done",
              time: row.item.ts,
              reason: failureReason(row.item.finished?.failure ?? null),
            }
          : first && origin
            ? {
                id: origin.sessionId,
                title: origin.name,
                state: "done",
                time: row.item.ts,
                session: true,
              }
            : legacyReport;
      return {
        ...shown,
        text:
          shown.kind === "failure" && report?.reason
            ? `${shown.text} · ${report.reason}`
            : shown.text,
        activity:
          running || steps || peer || report || child
            ? { tasks: running, steps, peer, report, child }
            : undefined,
        tableSource: tableSource ? id : undefined,
        copyText: trace ? undefined : copyText,
        speech: !trace && speech ? true : undefined,
        edit: trace ? undefined : edit,
        swipe: !trace && swipe,
        previewID: message?.role === "user" && speaker ? undefined : row.previewMessageId,
        target: targetOf(row, part, live),
        ...(signed(part) && {
          speaker: speaker?.image && !faced ? { ...speaker, image: undefined } : speaker,
          kind: part.kind === "user" ? "person" : part.kind,
        }),
        named: row.firstOfGroup && index === firstSigned,
        faced,
        id,
        gap: first ? gap : part.card ? 4 : 8,
        // Asked for a column 100 wide, the shared rule answers its share.
        share:
          part.images || part.card || part.widget
            ? linkCardWidth({
                windowWidth: 100,
                gutter: 0,
                avatarColumn: 0,
                mono: !state.groupId,
                byPerson: part.kind === "user" && !speaker,
              }) / 100
            : undefined,
        marker: first && row.marker ? markerText(row.marker) : undefined,
        reactions:
          index === reactedPart ? row.reactions.map(([emoji, count]) => ({ emoji, count })) : [],
      };
    });
  });
}

function markerText({ at, withTime }: NonNullable<ThreadRow["marker"]>) {
  const options = { locale: dateLocale(), today: t("Today"), yesterday: t("Yesterday"), withTime };
  return threadTimeMarkerLabel(at, options);
}

function current(id: string, group: boolean, row: string, key: string) {
  const turn = waitingRows.get(row);
  if (key && turn?.id === id && turn.group === group && turn.key === key) return;
  const thread = held.get(id);
  const current = thread?.rows.get(row);
  if (
    !key ||
    !current ||
    JSON.parse(current).prompt?.key !== key ||
    !!thread?.state.groupId !== group
  )
    throw Error();
}
export function question(
  id: string,
  group: boolean,
  row: string,
  key: string,
  intent: string,
  value: string,
) {
  current(id, group, row, key);
  return questions(id, key).intent(intent, value);
}
export function finishQuestion(
  id: string,
  group: boolean,
  row: string,
  key: string,
  error: string,
) {
  current(id, group, row, key);
  questions(id, key).finish(error);
  return "true";
}
export function closeCards(id: string) {
  closeQuestions(id);
  return "true";
}
export function answer(
  id: string,
  group: boolean,
  row: string,
  key: string,
  input: string,
  secret: string,
) {
  current(id, group, row, key);
  return submit(id, group, key, input, secret);
}

export function numberedRows(first: string[]) {
  return JSON.stringify(
    firstColumnNumbersRows(
      first.map((content) => ({
        type: "tr",
        children: [{ type: "td", content }, { type: "td" }],
      })),
    ),
  );
}

const histories = new Map<string, ThreadEntry[]>();
const transcripts = new Map<string, ThreadState>();
export function releaseTranscript(key: string) {
  histories.delete(key);
  transcripts.delete(key);
  return "true";
}
export function transcript(raw: string, context: Record<string, string>) {
  const parent = held.get(context.chat!);
  if (!parent || !context.key || (context.helper && !debugging)) throw Error();
  const { entries } = unwrap<{ entries: ThreadEntry[] }>(raw);
  const state = { ...parent.state, entries, layer: new Map(), backgroundTasks: [] };
  transcripts.set(context.key, state);
  const view = projectThreadView(entries, {
    imageStacks: true,
    rendersNothing: (item) =>
      (item.kind === "routine" && item.runId === context.runId) ||
      drawsNothing(item, (blocks) => visible(blocks).length > 0),
  });
  // A transcript cannot answer the parent's outstanding request.
  const rows = rowsOf({ ...view, waiting: null }, state, {
    ...blank(),
    state,
    mine: new Map(),
  }).map((row) => {
    const { target, copyText, edit, speech, swipe, previewID, ...plain } = row;
    if (plain.activity) {
      const { peer, report, ...rest } = plain.activity;
      plain.activity =
        report && !report.session
          ? { ...rest, report }
          : rest.child || rest.steps || rest.tasks
            ? rest
            : undefined;
    }
    if (plain.prompt) {
      const { title, detail, status } = plain.prompt;
      return {
        ...plain,
        prompt: undefined,
        kind: "bot",
        text: "",
        activity: { summary: [title, detail, status].filter(Boolean) },
      };
    }
    return plain;
  });
  const report = context.runId && unshownRunReport(entries, context.runId);
  if (report)
    rows.push({
      kind: "bot",
      id: "report",
      text: markdown(report),
      named: false,
      faced: false,
      gap: 14,
      reactions: [],
      routineResult: true,
    });
  return JSON.stringify({ rows });
}
export function exchange(raw: string, context: Record<string, string>) {
  const page = unwrap<{ entries: ThreadEntry[]; olderCursor?: string }>(raw);
  const olderCursor = page.olderCursor;
  const entries =
    context.before && context.key
      ? mergeEntries(page.entries, histories.get(context.key) ?? [])
      : page.entries;
  if (context.key) histories.set(context.key, entries);
  const messages =
    peerConversations(entries).find((p) => p.peerBotId === context.peer)?.messages ?? [];
  const rows = messages.map((m) => ({
    role: "bot" as const,
    botId: m.direction === "sent" ? context.own! : m.peerBotId,
    blocks: [{ kind: "text" as const, text: m.text }],
    createdAt: m.createdAt,
  }));
  const groups = computeMessageGroups(rows);
  return {
    older: olderCursor,
    rows: messages.map((m, i) => {
      const botId = rows[i]!.botId;
      const name = botId === context.own ? context.name : m.peerBotName;
      const group = groups[i]!;
      return {
        id: m.messageId,
        kind: "bot",
        text: markdown(stripPeerAddressPrefix(m.text)),
        named: group.isFirstOfGroup,
        faced: group.isLastOfGroup,
        speaker: botSpeaker({
          botId,
          name: roster.bots.get(botId)?.name || name || t("Bot"),
          avatarCharacter: roster.bots.get(botId)?.avatarCharacter ?? null,
        }),
        gap: group.isFirstOfGroup ? 14 : 3,
        reactions: [],
        marker: showsTimeMarker(messages[i - 1]?.createdAt, m.createdAt)
          ? threadTimeMarkerLabel(m.createdAt, {
              locale: dateLocale(),
              today: t("Today"),
              yesterday: t("Yesterday"),
            })
          : undefined,
      };
    }),
  };
}
