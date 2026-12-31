import { ORPCError } from "@orpc/server";
import { digest } from "@tangow/auth";
import type {
  Actor,
  EntryId,
  MessageBlock,
  ThreadEntry,
  ThreadEntryOf,
  ThreadSnapshot,
} from "@tangow/contracts";
import {
  clipText,
  isApprovalAskBlock,
  isSecretAskBlock,
  isWorkingStatus,
  projectThread,
  routineShownText,
} from "@tangow/core";
import { IsolationError } from "@tangow/db";
import type { z } from "zod";
import type {
  McpConversation,
  McpMessage,
  McpPending,
  McpSent,
  McpTurn,
  ReadConversationInput,
  SendMessageInput,
  WaitForReplyInput,
} from "./schemas.js";
import type { Client } from "./tools.js";

type Message = z.output<typeof McpMessage>;
type Pending = z.output<typeof McpPending>;
type Turn = z.output<typeof McpTurn>;
type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

/** The longest reply a turn carries whole: `read_conversation` reads the rest. */
const TURN_TEXT_CHARS = 4_000;
/** Thread pages read at most for one call: a long run can fill several with its tool steps. */
const MAX_PAGES = 10;
/** The cursor before a thread's first entry, whose sequence is 0. */
const NOTHING_READ = -1;
const UNREADABLE_REQUEST = "Something is waiting for an answer in Tangow.";

export interface ConversationContext {
  actor: Actor;
  grantId: string;
  signal: AbortSignal;
  connect: (actor: Actor, signal: AbortSignal) => Client;
}

/** The person's thread with their primary bot, which lives in their personal space. */
async function openConversation({ actor, signal, connect }: ConversationContext) {
  const { primaryBotId: botId, primarySpaceId } = await connect(actor, signal).me();
  if (!botId || !primarySpaceId) throw new IsolationError();
  const home = { ...actor, spaceId: primarySpaceId };
  return {
    botId,
    signal,
    client: connect(home, signal),
    until: (s: AbortSignal) => connect(home, s),
  };
}
type Conversation = Awaited<ReturnType<typeof openConversation>>;

export async function readConversation(
  context: ConversationContext,
  { before, limit, maxChars }: z.output<typeof ReadConversationInput>,
): Promise<z.output<typeof McpConversation>> {
  const chat = await openConversation(context);
  const { client, botId } = chat;
  const snapshot = await client.threads.get({ botId });
  const pending = pendingOf(snapshot);
  let page: Pick<ThreadSnapshot, "entries" | "olderCursor"> = before
    ? await client.threads.messages({ botId, before: before as EntryId })
    : snapshot;
  let messages = messagesOf(page.entries, maxChars, pending?.entryId);
  for (let pages = 1; messages.length < limit && page.olderCursor && pages < MAX_PAGES; pages++) {
    page = await olderPage(chat, page);
    messages = messagesOf(page.entries, maxChars, pending?.entryId);
  }
  const shown = messages.slice(-limit);
  return {
    messages: shown,
    olderCursor: messages.length > shown.length ? shown[0]!.id : page.olderCursor,
    state: stateOf(snapshot),
    cursor: lastSeq(snapshot.entries, NOTHING_READ),
    ...(pending ? { pending: pending.request } : {}),
  };
}

export async function waitForReply(
  context: ConversationContext,
  { cursor, timeoutSeconds }: z.output<typeof WaitForReplyInput>,
): Promise<Turn> {
  return waitForTurn(await openConversation(context), cursor, timeoutSeconds);
}

export async function sendMessage(
  context: ConversationContext,
  { text, requestId, waitSeconds }: z.output<typeof SendMessageInput>,
): Promise<z.output<typeof McpSent>> {
  const chat = await openConversation(context);
  let cursor: number;
  try {
    const sent = await chat.client.threads.send({
      botId: chat.botId,
      text,
      // The same request sent again gets the first send back instead of running the work twice.
      clientNonce: `mcp:${context.grantId}:${digest(JSON.stringify([requestId, text]))}`,
      keepWaitingCard: true,
    });
    cursor = sent.seq;
  } catch (error) {
    if (!(error instanceof ORPCError) || error.code !== "CONFLICT") throw error;
    const snapshot = await chat.client.threads.get({ botId: chat.botId });
    const { turn } = await readTurn(chat, lastSeq(snapshot.entries, NOTHING_READ), snapshot);
    if (!turn.pending) throw error;
    return { ...turn, delivered: false };
  }
  return { ...(await waitForTurn(chat, cursor, waitSeconds)), delivered: true };
}

export async function stopWork(context: ConversationContext): Promise<{ stopped: true }> {
  const { client, botId } = await openConversation(context);
  await client.threads.stop({ botId });
  return { stopped: true };
}

/** Returns once the bot has nothing left to do after `cursor`, needs the person, or time is up. */
async function waitForTurn(chat: Conversation, cursor: number, seconds: number): Promise<Turn> {
  const signal = AbortSignal.any([chat.signal, AbortSignal.timeout(seconds * 1000)]);
  let view = await readTurn(chat, cursor);
  if (view.settled || seconds === 0) return view.turn;
  const events = await chat
    .until(signal)
    .threads.subscribe({ botId: chat.botId, cursor: view.head });
  for await (const event of events) {
    if (event.seq <= view.head || event.type === "thread.progress") continue;
    view = await readTurn(chat, cursor);
    if (view.settled) return view.turn;
  }
  return (await readTurn(chat, cursor)).turn;
}

async function readTurn(chat: Conversation, cursor: number, read?: ThreadSnapshot) {
  const snapshot = read ?? (await chat.client.threads.get({ botId: chat.botId }));
  let page: Pick<ThreadSnapshot, "entries" | "olderCursor"> = snapshot;
  for (let pages = 1; page.olderCursor && pages < MAX_PAGES; pages++) {
    const oldest = page.entries[0];
    if (oldest && oldest.seq <= cursor) break;
    page = await olderPage(chat, page);
  }
  const fresh = page.entries.filter((entry) => entry.seq > cursor);
  const pending = pendingOf(snapshot);
  const messages = messagesOf(fresh, TURN_TEXT_CHARS, pending?.entryId).filter(
    (message) => message.from === "bot",
  );
  const ended = fresh.some((entry) => entry.type === "run.finished" || entry.type === "run.recap");
  const state = stateOf(snapshot);
  const turn: Turn = {
    // A failure from before the cursor was already told.
    state: state === "failed" && !ended ? "idle" : state,
    messages,
    cursor: lastSeq(fresh, cursor),
    ...(pending ? { pending: pending.request } : {}),
  };
  const settled = state === "waiting" || (state !== "working" && (ended || messages.length > 0));
  return { turn, settled, head: snapshot.cursor };
}

async function olderPage(
  { client, botId }: Conversation,
  page: Pick<ThreadSnapshot, "entries" | "olderCursor">,
) {
  const older = await client.threads.messages({ botId, before: page.olderCursor ?? undefined });
  return { entries: [...older.entries, ...page.entries], olderCursor: older.olderCursor };
}

const lastSeq = (entries: readonly ThreadEntry[], from: number) =>
  entries.reduce((last, entry) => Math.max(last, entry.seq), from);

function stateOf({ run }: ThreadSnapshot): Turn["state"] {
  if (!run) return "idle";
  if (run.status === "waiting_input" || run.status === "waiting_takeover") return "waiting";
  if (isWorkingStatus(run.status)) return "working";
  return run.status === "failed" ? "failed" : "idle";
}

/**
 * What the person and the bot wrote, and the files that came with it. Tool steps, reasoning,
 * exchanges between bots and the card still waiting, which `pending` carries, are left out.
 */
function messagesOf(
  entries: readonly ThreadEntry[],
  maxChars: number,
  waitingEntryId: string | undefined,
): Message[] {
  const written: { entry: ThreadEntry; lastSeq: number; blocks: MessageBlock[] }[] = [];
  for (const entry of entries) {
    const blocks = entry.id === waitingEntryId ? [] : writtenBlocks(entry);
    if (blocks.length === 0) continue;
    const last = written.at(-1);
    // A run's message is stored as one entry per block, written together.
    if (
      last?.lastSeq === entry.seq - 1 &&
      entry.runId &&
      last.entry.runId === entry.runId &&
      last.entry.type !== "user.message" &&
      entry.type !== "user.message"
    ) {
      last.blocks.push(...blocks);
      last.lastSeq = entry.seq;
    } else {
      written.push({ entry, lastSeq: entry.seq, blocks: [...blocks] });
    }
  }
  return written.flatMap(({ entry, blocks }) => {
    const full = blocks.map(textOf).filter(Boolean).join("\n\n").trim();
    const attachments = blocks.flatMap((block) =>
      block.kind === "file" || block.kind === "image" ? [block.name] : [],
    );
    if (!full && attachments.length === 0) return [];
    const text = clipText(full, maxChars);
    return {
      id: entry.id,
      from: entry.type === "user.message" ? ("user" as const) : ("bot" as const),
      text,
      truncated: text !== full,
      ...(attachments.length > 0 ? { attachments } : {}),
      at: entry.ts,
    };
  });
}

function writtenBlocks(entry: ThreadEntry): MessageBlock[] {
  switch (entry.type) {
    case "user.message":
      // `card` repeats an answer its card holds; `parent` is a bot writing to its helper.
      return entry.payload.source === "card" || entry.payload.source === "parent"
        ? []
        : entry.payload.blocks;
    case "assistant.text":
    case "bot.text":
      return entry.payload.blocks;
    case "assistant.ask":
    case "assistant.choice":
      return [entry.payload.block];
    case "routine.finished":
      return routineBlocks(entry);
    default:
      return [];
  }
}

function routineBlocks({ payload }: ThreadEntryOf<"routine.finished">): MessageBlock[] {
  const text = routineShownText(payload);
  return text ? [{ kind: "text", text }] : [];
}

function textOf(block: MessageBlock): string {
  switch (block.kind) {
    case "text":
      return block.text;
    case "card":
      return block.lines.map(({ k, v }) => `${k}: ${v}`).join("\n");
    case "ask":
      return askText(block);
    case "choice":
      return block.question;
    default:
      return "";
  }
}

function askText(block: AskBlock): string {
  const { questions = [] } = block;
  if (questions.length < 2) return questions[0]?.question ?? block.text;
  return questions
    .map(({ question, options = [] }) =>
      options.length > 0
        ? `${question} (${options.map(({ label }) => label).join(", ")})`
        : question,
    )
    .join("\n");
}

/** The card of the run that waits, and what the client may do about it. */
function pendingOf(snapshot: ThreadSnapshot): { entryId?: string; request: Pending } | undefined {
  const { run, entries } = snapshot;
  if (!run || stateOf(snapshot) !== "waiting") return undefined;
  if (run.status === "waiting_takeover") {
    const reason = entries
      .flatMap((entry) =>
        entry.type === "assistant.text" && entry.runId === run.id ? entry.payload.blocks : [],
      )
      .findLast((block) => block.kind === "computer");
    return {
      request: {
        kind: "takeover",
        text: reason?.kind === "computer" ? reason.text : UNREADABLE_REQUEST,
        answerWith: "tangow_app",
      },
    };
  }
  const { items, open } = projectThread(entries);
  const card = open.findLast((waiting) => waiting.runId === run.id);
  const item = items.find(({ id }) => id === card?.itemId);
  if (item?.kind === "effect" && item.card) {
    return { entryId: card?.entryId, request: requestOf(item.card) };
  }
  const entry = entries.find(({ id }) => id === card?.entryId);
  if (entry?.type === "assistant.ask") {
    return { entryId: entry.id, request: requestOf(entry.payload.block) };
  }
  if (entry?.type === "assistant.choice") {
    const { question, options } = entry.payload.block;
    return {
      entryId: entry.id,
      request: {
        kind: "question",
        text: question,
        options: options.map(({ label }) => label),
        answerWith: "send_message",
      },
    };
  }
  return { request: { kind: "approval", text: UNREADABLE_REQUEST, answerWith: "tangow_app" } };
}

function requestOf(block: AskBlock): Pending {
  if (isSecretAskBlock(block)) {
    return { kind: "secret", text: block.text, answerWith: "tangow_app" };
  }
  if (isApprovalAskBlock(block)) {
    const { draft } = block;
    const text = [
      block.text,
      block.detail,
      draft?.recipients.map(({ role, address }) => `${role}: ${address}`).join("\n"),
      draft?.subject,
      draft?.body,
    ]
      .filter(Boolean)
      .join("\n");
    return { kind: "approval", text, answerWith: "tangow_app" };
  }
  const { questions = [], actions = [] } = block;
  const options = questions.length === 1 ? (questions[0]?.options ?? []) : actions;
  return {
    kind: "question",
    text: askText(block),
    ...(questions.length < 2 && options.length > 0
      ? { options: options.map(({ label }) => label) }
      : {}),
    answerWith: "send_message",
  };
}
