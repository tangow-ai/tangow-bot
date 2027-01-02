import { randomUUID } from "node:crypto";
import type { SessionEntryDraft } from "@tangow/adapter-kit";
import type { MessageBlock, ReplyQuestion, SessionEntry, SessionEntryOf } from "@tangow/contracts";
import { EntryId, SessionId } from "@tangow/contracts";
import type { Prisma, PrismaClient, Run, Thread } from "./client.js";
import { markThreadUnread } from "./groups.js";
import { appendRunBlocksInTransaction, appendSessionEntryInTransaction } from "./sessions.js";

/**
 * A follow-up answers the whole batch assigned to it, even before the runtime first claims
 * steering. Only an in-app message with no outside messages in that batch is the user's alone.
 */
export async function followUpSourceRole(
  db: Prisma.TransactionClient,
  run: Pick<Run, "id" | "trigger" | "sourceMessageId">,
  sourceMessage?: { type: string; payload: unknown; seq: number } | null,
): Promise<"user" | undefined> {
  if (run.trigger !== "follow_up" || !run.sourceMessageId) return undefined;
  const source =
    sourceMessage ??
    (await db.sessionEntry.findUnique({
      where: { id: run.sourceMessageId },
      select: { type: true, payload: true, seq: true },
    }));
  if (
    source?.type !== "user.message" ||
    (source.payload as { source?: unknown } | null)?.source !== "app"
  )
    return undefined;
  const outside = await db.steeringMessage.findFirst({
    where: { runId: run.id, untrusted: true, message: { seq: { lte: source.seq } } },
    select: { id: true },
  });
  return outside ? undefined : "user";
}

export interface CreateThreadMessageInput {
  threadId: string;
  role: "user" | "system";
  blocks: MessageBlock[];
  voice?: true;
  replyToMessageId?: string;
  replyQuote?: string;
  clientNonce?: string;
  markUnread?: boolean;
  agent?: { name: string };
  /** Where a person's message came from; a channel post is told by its block. */
  source?: SessionEntryOf<"user.message">["payload"]["source"];
  /** The bot whose feed shows the entry, for a thread with no bot of its own. */
  feedBotId?: string;
  /** The bots a group send addresses, in the order it dispatches them. */
  targets?: string[];
  /** Who wrote a person's message in a group; absent, the thread's own person. */
  authorId?: string;
}

/** A person's message whose clientNonce the thread already holds: the first delivery stands. */
export class DuplicateMessageError extends Error {
  constructor(readonly entry: SessionEntry) {
    super(`Message ${entry.id} already carries this clientNonce`);
    this.name = "DuplicateMessageError";
  }
}

export async function createThreadMessage(prisma: PrismaClient, input: CreateThreadMessageInput) {
  return prisma.$transaction((tx: Prisma.TransactionClient) =>
    createThreadMessageInTransaction(tx, input),
  );
}

/** A person's message, or a system note, as the newest entry of the thread's main session. */
export async function createThreadMessageInTransaction(
  tx: Prisma.TransactionClient,
  input: CreateThreadMessageInput,
): Promise<SessionEntry> {
  const thread = await markThread(
    tx,
    input.threadId,
    input.markUnread ?? false,
    input.role === "user" ? { userId: input.authorId } : undefined,
  );
  const id = EntryId.parse(randomUUID());
  const entry = await appendSessionEntryInTransaction(tx, {
    ...threadMessageEntry(input),
    id,
    sessionId: thread.sessionId,
    feedBotId: input.feedBotId ?? thread.botId ?? undefined,
  } as SessionEntryDraft);
  if (entry.id !== id) throw new DuplicateMessageError(entry);
  return entry;
}

function threadMessageEntry(input: CreateThreadMessageInput) {
  if (input.role === "system") {
    const text = input.blocks
      .flatMap((block) => ("text" in block && typeof block.text === "string" ? [block.text] : []))
      .join("\n");
    return { type: "system.note", payload: { text } } as const;
  }
  return {
    type: "user.message",
    payload: {
      blocks: input.blocks,
      ...(input.voice && { voice: input.voice }),
      ...(input.replyToMessageId
        ? {
            replyTo: {
              entryId: input.replyToMessageId as EntryId,
              ...(input.replyQuote ? { quote: input.replyQuote } : {}),
            },
          }
        : {}),
      ...(input.clientNonce ? { clientNonce: input.clientNonce } : {}),
      ...(input.targets ? { targets: input.targets } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.authorId ? { authorId: input.authorId } : {}),
      source:
        input.source ??
        (input.blocks.some((block) => block.kind === "channel_message") ? "channel" : "app"),
    },
  } as const;
}

export interface CreateBotMessageInput {
  threadId: string;
  botId: string;
  blocks: MessageBlock[];
  /** The run that wrote the words; without one they are the bot's words outside any run. */
  runId?: string;
  /** The live voice said them, not the bot. */
  voice?: true;
  toPerson?: true;
  midTurn?: true;
  yourTurn?: ReplyQuestion;
  markUnread?: boolean;
}

/**
 * A bot's words in a thread: a run's blocks as its entries, or a `bot.text` outside any run. The
 * thread turns unread unless the caller says otherwise. Returns the first entry's id, none when no
 * block makes an entry.
 */
export async function createBotMessageInTransaction(
  tx: Prisma.TransactionClient,
  input: CreateBotMessageInput,
  append: typeof appendSessionEntryInTransaction = appendSessionEntryInTransaction,
): Promise<EntryId | undefined> {
  const thread = await markThread(tx, input.threadId, input.markUnread ?? true);
  const id = EntryId.parse(randomUUID());
  if (input.runId) {
    const written = await appendRunBlocksInTransaction(
      tx,
      {
        id,
        runId: input.runId,
        botId: input.botId,
        toPerson: input.toPerson,
        midTurn: input.midTurn,
        yourTurn: input.yourTurn,
      },
      input.blocks,
      append,
    );
    return written ? id : undefined;
  }
  await append(tx, {
    id,
    type: "bot.text",
    sessionId: thread.sessionId,
    botId: input.botId,
    payload: { blocks: input.blocks, ...(input.voice && { voice: input.voice }) },
  });
  return id;
}

/**
 * The thread an entry goes in. `unread` turns it unread for everyone; a person's message in a
 * group (`author`, the thread's own person when no id is given) is unread for its other people.
 */
async function markThread(
  tx: Prisma.TransactionClient,
  threadId: string,
  unread: boolean,
  author?: { userId?: string },
) {
  // Thread row before any person row, the order a group send and the append below take.
  const [locked] = await tx.$queryRaw<
    Pick<Thread, "id" | "sessionId" | "botId" | "memberBotId" | "groupId" | "userId">[]
  >`
    SELECT id, "sessionId", "botId", "memberBotId", "groupId", "userId"
    FROM threads WHERE id = ${threadId} FOR UPDATE`;
  // Keep Prisma's record-not-found error for a missing thread.
  const thread = locked ?? (await tx.thread.findUniqueOrThrow({ where: { id: threadId } }));
  if (unread) await markThreadUnread(tx, thread);
  else if (author && thread.groupId) {
    await markThreadUnread(tx, thread, author.userId ?? thread.userId);
  }
  return {
    sessionId: SessionId.parse(thread.sessionId),
    botId: thread.botId ?? thread.memberBotId,
  };
}
