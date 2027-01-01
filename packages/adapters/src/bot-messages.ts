import { randomUUID } from "node:crypto";
import { runContinueJob } from "@tangow/adapter-kit";
import type { BotMessageIntent, EntryId, Peer, SessionId } from "@tangow/contracts";
import type { PersonSpace } from "@tangow/core";
import {
  BOT_MESSAGE_MAX_HOPS,
  BOT_MESSAGE_MAX_LENGTH,
  botMessageHopExhausted,
  buildBotMessageWakePrompt,
  clampBotMessage,
  nextBotMessageHop,
  renderBotDirectory,
  resolveBotAddress,
  spaceLabel,
} from "@tangow/core";
import type { Prisma, PrismaClient } from "@tangow/db";
import {
  appendSessionEntryInTransaction,
  canContinueExternalAgentRun,
  loadBotMessageContext,
  markThreadsUnread,
  personSpaces,
  sharedWithFilter,
  threadEntryByNonce,
  threadEventSeq,
  withTransactionRetry,
} from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { ExecutorDeps } from "./executor.js";

type RunHopSource = {
  sourceMessageId?: string | null;
  routineId?: string | null;
  trigger?: string;
};

/**
 * The hop the run sits at: the deepest of the bot message or group handoff that woke it and
 * the hop its routine inherited when a bot created it mid-chain. A run a person started
 * carries none of these, so it starts at 0. A routine run whose routine is gone (routineId
 * null) cannot prove where it started, so it counts as the end of the chain.
 */
export async function resolveRunHop(
  db: Pick<PrismaClient, "sessionEntry" | "routine">,
  run: RunHopSource,
): Promise<number> {
  // Only a scheduled routine run always has a routine: a webhook run may never have had one.
  if (run.routineId === null && run.trigger === "routine") {
    return BOT_MESSAGE_MAX_HOPS;
  }
  const [source, routine] = await Promise.all([
    run.sourceMessageId
      ? db.sessionEntry.findUnique({
          where: { id: run.sourceMessageId },
          select: { type: true, payload: true },
        })
      : null,
    run.routineId
      ? db.routine.findUnique({ where: { id: run.routineId }, select: { inheritedHop: true } })
      : null,
  ]);
  // The run row is read once, so a routine deleted during its own run still has an id here.
  if (run.routineId && !routine) return BOT_MESSAGE_MAX_HOPS;
  const sourceHop =
    source?.type === "bot.message.received" || source?.type === "handoff"
      ? ((source.payload as { hop?: number }).hop ?? 0)
      : 0;
  return Math.max(sourceHop, routine?.inheritedHop ?? 0);
}

type Db = PrismaClient | Prisma.TransactionClient;

async function exchangeOf(
  db: Db,
  sourceMessageId: string | null | undefined,
): Promise<EntryId | undefined> {
  if (!sourceMessageId) return undefined;
  const woke = await db.sessionEntry.findUnique({
    where: { id: sourceMessageId },
    select: { type: true, payload: true },
  });
  return woke?.type === "bot.message.received"
    ? ((woke.payload as { exchangeId: string }).exchangeId as EntryId)
    : undefined;
}

/** Was the exchange that woke the run opened by `botId`? */
async function exchangeOpenedBy(
  db: Db,
  sourceMessageId: string | null | undefined,
  botId: string,
): Promise<boolean> {
  const exchangeId = await exchangeOf(db, sourceMessageId);
  return Boolean(
    exchangeId &&
      (await db.sessionEntry.findFirst({
        where: { id: exchangeId, type: "bot.message.sent", botId },
        select: { id: true },
      })),
  );
}

/**
 * The bots a run may message: the one rule behind message_bot's lookup, its re-check at commit and
 * the teammate directory. A bot reaches its person's own bots in its space. The person's primary
 * bot, run by them, reaches every bot they can use in every live space they belong to, their own
 * and the ones shared with them; `spaces` then names those spaces. A bot of another space also
 * reaches the primary bot inside an exchange the primary bot opened, to answer it. A result or
 * status also goes back to the bot that asked, `repliesTo`, a shared one included, while the
 * person can still use it in this space.
 */
async function addressableBots(
  db: Db,
  run: { botId: string; userId: string; spaceId: string; sourceMessageId?: string | null },
  repliesTo?: string,
): Promise<{ where: Prisma.BotWhereInput; spaces?: PersonSpace[] }> {
  const primaryBotId =
    (await db.user.findUnique({ where: { id: run.userId }, select: { primaryBotId: true } }))
      ?.primaryBotId ?? null;
  if (primaryBotId === run.botId) {
    const spaces = await personSpaces(db, run.userId);
    const spaceId = { in: spaces.map((space) => space.id) };
    return {
      where: {
        OR: [
          { spaceId, userId: run.userId, archivedAt: null },
          sharedWithFilter(run.userId, spaceId),
        ],
      },
      spaces,
    };
  }
  const own = { spaceId: run.spaceId, userId: run.userId, archivedAt: null };
  const reach: Prisma.BotWhereInput[] = [own];
  if (primaryBotId && (await exchangeOpenedBy(db, run.sourceMessageId, primaryBotId))) {
    reach.push({ id: primaryBotId, archivedAt: null });
  }
  if (repliesTo) {
    reach.push({
      id: repliesTo,
      space: { deletingAt: null, memberships: { some: { userId: run.userId } } },
      ...sharedWithFilter(run.userId, run.spaceId),
    });
  }
  return { where: reach.length === 1 ? own : { OR: reach } };
}

/** Cap the roster so a large Space cannot flood the prompt. */
const BOT_DIRECTORY_LIMIT = 40;

/**
 * The teammate directory: the bots message_bot can reach from this run, each named with its space
 * when the run reaches past its own, since two spaces can each have a bot of the same name.
 */
export async function loadBotDirectory(
  prisma: Db,
  run: { botId: string; userId: string; spaceId: string; sourceMessageId?: string | null },
) {
  const { where, spaces } = await addressableBots(prisma, run);
  const peers = await prisma.bot.findMany({
    where: { AND: [where, { id: { not: run.botId }, thread: { isNot: null } }] },
    select: {
      id: true,
      name: true,
      title: true,
      visibility: true,
      description: true,
      spaceId: true,
      userId: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: BOT_DIRECTORY_LIMIT,
  });
  const labels = new Map(spaces?.map((space) => [space.id, spaceLabel(space)]));
  const directory = renderBotDirectory(
    peers.map((peer) => ({
      id: peer.id,
      name: peer.name,
      // How its owner set up a bot shared with the person stays the owner's, as in their bot list.
      ...(peer.userId === run.userId ? { title: peer.title, description: peer.description } : {}),
      space: labels.get(peer.spaceId),
    })),
  );
  return {
    directory,
    hasPrivateBot: peers.some(
      (peer) => peer.userId === run.userId && peer.visibility === "private",
    ),
  };
}

export async function appendBotMessageInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    sender: { sessionId: SessionId; botId: string; runId?: string; peer: Peer };
    receiver: { sessionId: SessionId; botId: string; peer: Peer };
    sentId: string;
    receivedId: string;
    sourceMessageId: string | null | undefined;
    text: string;
    intent: BotMessageIntent;
    hop: number;
    deliveryKey?: string;
    /** Opens an exchange of its own instead of carrying on the one that woke the sender. */
    newExchange?: boolean;
    privateDelegation?: boolean;
  },
): Promise<void> {
  const sentId = input.sentId as EntryId;
  const exchangeId =
    (input.newExchange ? undefined : await exchangeOf(tx, input.sourceMessageId)) ?? sentId;
  const { text, intent, hop } = input;
  const sent = await appendSessionEntryInTransaction(tx, {
    id: sentId,
    type: "bot.message.sent",
    sessionId: input.sender.sessionId,
    botId: input.sender.botId,
    ...(input.sender.runId ? { runId: input.sender.runId } : {}),
    payload: { to: input.receiver.peer, text, intent, hop, exchangeId },
  });
  await appendSessionEntryInTransaction(tx, {
    id: input.receivedId as EntryId,
    type: "bot.message.received",
    sessionId: input.receiver.sessionId,
    feedBotId: input.receiver.botId,
    payload: {
      from: input.sender.peer,
      fromSessionId: sent.sessionId,
      fromEntryId: sentId,
      ...(input.privateDelegation ? { privateDelegation: true as const } : {}),
      text,
      intent,
      hop,
      exchangeId,
      ...(input.deliveryKey ? { clientNonce: input.deliveryKey } : {}),
    },
  });
}

/** Keep a late delivery in the conversation without restarting a stopped request. */
export async function queueBotMessageRun(
  tx: Prisma.TransactionClient,
  scope: { spaceId: string; threadId: string; botId: string; userId: string },
  sourceMessageId: string,
  message: { from: { id: string; name: string }; text: string; intent?: BotMessageIntent },
) {
  const delivered = await loadBotMessageContext(tx, sourceMessageId);
  const externalAgentRunId = delivered?.externalAgentRunId;
  if (!(await canContinueExternalAgentRun(tx, externalAgentRunId))) return null;
  const prompt = buildBotMessageWakePrompt({
    ...message,
    repliesToRequest: delivered?.repliesToRequest,
  });
  const task = await tx.task.create({ data: { ...scope, prompt, status: "queued" } });
  const run = await tx.run.create({
    data: {
      ...scope,
      taskId: task.id,
      status: "queued",
      trigger: "bot_message",
      externalAgentRunId,
      sourceMessageId,
    },
    select: { id: true },
  });
  return run.id;
}

/** A target this run cannot reach, as opposed to a delivery that may succeed on a retry. */
function unreachable(error: string) {
  return { ok: false as const, error, unreachable: true as const };
}

type BotMessageRun = RunHopSource & {
  id: string;
  spaceId: string;
  threadId: string;
  botId: string;
  userId: string;
  privateDelegation?: boolean;
};

export async function messageBot(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs">,
  run: BotMessageRun,
  sender: { id: string; name: string },
  input: {
    bot_id?: string;
    confirm_name?: string;
    message: string;
    intent?: BotMessageIntent;
    deliveryKey?: string;
  },
  options?: { allowTerminalSource?: boolean },
) {
  const message = String(input.message ?? "").trim();
  if (!message) return { ok: false as const, error: "message is required" };
  if (message.length > BOT_MESSAGE_MAX_LENGTH) {
    return {
      ok: false as const,
      error: `message exceeds the ${BOT_MESSAGE_MAX_LENGTH} character limit`,
    };
  }

  const sourceContext = await loadBotMessageContext(deps.prisma, run.sourceMessageId);
  const intent = input.intent ?? "request";
  const hop = nextBotMessageHop(await resolveRunHop(deps.prisma, run));
  const answersRequest =
    (intent === "result" || intent === "status") &&
    (sourceContext?.intent === undefined ||
      sourceContext.intent === "request" ||
      sourceContext.intent === "question");
  const repliesTo = answersRequest ? sourceContext?.fromBotId : undefined;

  const candidates = await deps.prisma.bot.findMany({
    where: (await addressableBots(deps.prisma, run, repliesTo)).where,
    select: {
      id: true,
      name: true,
      title: true,
      spaceId: true,
      userId: true,
      thread: { select: { id: true, sessionId: true } },
    },
  });
  const target = resolveBotAddress(candidates, {
    botId: input.bot_id,
    name: input.confirm_name,
  });
  if (!target) return unreachable("no bot found with that id or name");
  if (target.id === sender.id) return { ok: false as const, error: "a bot cannot message itself" };
  // A bot shared with the person answers them in their own thread with it, never its owner's.
  const targetThread =
    target.userId === run.userId
      ? target.thread
      : await deps.prisma.thread.upsert({
          where: { memberBotId_userId: { memberBotId: target.id, userId: run.userId } },
          create: { spaceId: target.spaceId, memberBotId: target.id, userId: run.userId },
          update: {},
          select: { id: true, sessionId: true },
        });
  if (!targetThread) return unreachable(`${target.name} has no chat to deliver to`);
  const returnsToSender =
    options?.allowTerminalSource === true &&
    answersRequest &&
    sourceContext?.fromBotId === target.id;
  if (botMessageHopExhausted(hop) && !returnsToSender) {
    return {
      ok: false as const,
      error:
        "bot-to-bot message limit reached for this chain; report back to the user instead of messaging another bot",
    };
  }

  const targetThreadId = targetThread.id;
  const targetSessionId = targetThread.sessionId;

  // A tool call can be re-executed after a lease expiry, so a delivery has to be
  // replayable: without this the recipient is messaged twice and woken twice.
  const deliveryKey = input.deliveryKey ? `bot-message:${input.deliveryKey}` : undefined;
  const replayed = () =>
    ({
      ok: true as const,
      botId: target.id,
      name: target.name,
      delivered: message,
      replayed: true as const,
      note: `Already sent to ${target.name} in this turn; it was not sent again.`,
    }) as const;

  const committed = await withTransactionRetry(() =>
    deps.prisma.$transaction(async (tx) => {
      for (const threadId of [run.threadId, targetThreadId].sort()) {
        await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
      }
      // Under both thread locks, so a concurrent retry waits and then finds this delivery.
      if (deliveryKey && (await threadEntryByNonce(tx, targetThreadId, deliveryKey))) {
        return { ok: true as const, replayed: true as const };
      }

      const senderStillRunning = await tx.run.findFirst({
        where: {
          id: run.id,
          spaceId: run.spaceId,
          threadId: run.threadId,
          botId: run.botId,
          userId: run.userId,
          status: options?.allowTerminalSource ? { in: ["completed", "failed"] } : "running",
          // A stop can settle the return while delivery waits for the thread locks.
          ...(options?.allowTerminalSource ? { botOutcomeReturnedAt: null } : {}),
        },
        select: {
          id: true,
          sessionId: true,
          status: true,
          bot: { select: { visibility: true, userId: true } },
        },
      });
      if (!senderStillRunning)
        return { ok: false as const, error: "source run is no longer active" };

      // Re-read the target inside the transaction: it can be archived between
      // resolving it above and committing here.
      const addressing = await addressableBots(tx, run, repliesTo);
      const stillAddressable = await tx.bot.findFirst({
        where: { AND: [addressing.where, { id: target.id }] },
        select: { id: true, visibility: true, userId: true },
      });
      if (!stillAddressable) return unreachable(`${target.name} is no longer available`);
      // A bot of another space answers the primary bot only inside an exchange the primary bot
      // opened, so a request it sends there opens one even when another bot's message woke it.
      const newExchange =
        addressing.spaces !== undefined &&
        target.spaceId !== run.spaceId &&
        !(await exchangeOpenedBy(tx, run.sourceMessageId, run.botId));

      // Both sides in one transaction so a failed notify cannot leave one delivered and the other
      // blank. The delivery is the recipient's prompt, but it is still unread peer activity.
      await markThreadsUnread(tx, [run.threadId, targetThreadId]);
      const receivedId = randomUUID();
      await appendBotMessageInTransaction(tx, {
        sender: {
          sessionId: senderStillRunning.sessionId as SessionId,
          botId: run.botId,
          runId: senderStillRunning.status === "running" ? run.id : undefined,
          peer: { kind: "bot", botId: sender.id, name: sender.name },
        },
        receiver: {
          sessionId: targetSessionId as SessionId,
          botId: target.id,
          peer: { kind: "bot", botId: target.id, name: target.name },
        },
        sentId: randomUUID(),
        receivedId,
        sourceMessageId: run.sourceMessageId,
        text: message,
        intent,
        hop,
        deliveryKey,
        newExchange,
        privateDelegation:
          run.privateDelegation &&
          senderStillRunning.bot.userId === run.userId &&
          senderStillRunning.bot.visibility === "private" &&
          stillAddressable.userId === run.userId &&
          stillAddressable.visibility === "private",
      });
      const runId = await queueBotMessageRun(
        tx,
        { spaceId: target.spaceId, botId: target.id, threadId: targetThreadId, userId: run.userId },
        receivedId,
        { from: sender, text: message, intent },
      );
      return {
        ok: true as const,
        runId,
        targetEventSeq: await threadEventSeq(tx, targetThreadId),
        senderEventSeq: await threadEventSeq(tx, run.threadId),
      };
    }),
  );
  if ("replayed" in committed) return replayed();
  if (!committed.ok) return committed;

  await deps.events.notify(targetThreadId, committed.targetEventSeq).catch((error) => {
    getLogger().error("bot message realtime notification", error);
  });
  await deps.events.notify(run.threadId, committed.senderEventSeq).catch((error) => {
    getLogger().error("bot message sender echo notification", error);
  });
  if (committed.runId)
    await deps.jobs.enqueue(runContinueJob(committed.runId)).catch((error) => {
      // The queued run is durable; the job reconciler repairs a missed wake.
      getLogger().error("bot message enqueue", error);
    });
  return {
    ok: true as const,
    botId: target.id,
    name: target.name,
    delivered: message,
    note: `Sent to ${target.name}. Delivery is async; a reply wakes you later as a new message. Do not do what you asked ${target.name} to do yourself; continue only independent work, or end your turn. Send another update later only if it adds something new.`,
  };
}

/** Return a delegated run's terminal outcome unless it already sent one explicitly. */
export async function returnBotMessageOutcome(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs">,
  run: BotMessageRun,
  sender: { id: string; name: string },
  text: string,
  intent: "result" | "status" = "result",
) {
  const source = await loadBotMessageContext(deps.prisma, run.sourceMessageId);
  if (!source) {
    await markBotOutcomeReturned(deps.prisma, run.id);
    // Handled: nothing to deliver. Return true so callers do not release a reservation.
    return true;
  }
  const sourceIntent = source.intent ?? "request";
  if (sourceIntent !== "request" && sourceIntent !== "question") {
    await markBotOutcomeReturned(deps.prisma, run.id);
    return true;
  }
  // Only an explicit result counts as a terminal outcome. Interim message_bot
  // status updates must not suppress the automatic final return.
  const alreadyReturned = await deps.prisma.sessionEntry.findFirst({
    where: {
      runId: run.id,
      type: "bot.message.sent",
      AND: [
        { payload: { path: ["intent"], equals: "result" } },
        { payload: { path: ["to", "botId"], equals: source.fromBotId } },
      ],
    },
    select: { id: true },
  });
  if (alreadyReturned) {
    await markBotOutcomeReturned(deps.prisma, run.id);
    return true;
  }
  const outcome = await messageBot(
    deps,
    run,
    sender,
    {
      bot_id: source.fromBotId,
      message: clampBotMessage(text),
      intent,
      // One key per run so status vs result (executor vs reconciler) cannot double-deliver.
      deliveryKey: `auto-outcome:${run.id}`,
    },
    { allowTerminalSource: true },
  );
  // A requester this run can no longer reach, such as a former primary bot, never will: settle the
  // return instead of retrying it on every scan.
  if (!outcome.ok && !("unreachable" in outcome)) return false;
  await markBotOutcomeReturned(deps.prisma, run.id);
  return true;
}

async function markBotOutcomeReturned(prisma: PrismaClient, runId: string) {
  await prisma.run.updateMany({
    where: {
      id: runId,
      status: { in: ["completed", "failed"] },
      botOutcomeReturnedAt: null,
    },
    data: { botOutcomeReturnedAt: new Date() },
  });
}
