import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { runContinueJob, runJobKey } from "@tangow/adapter-kit";
import { settleCancelledRunCards } from "@tangow/adapters";
import {
  ACTIVE_RUN_STATUSES,
  isSecretAskBlock,
  renderExternalAgentMessage,
  secretRedactor,
} from "@tangow/core";
import type { Prisma, SessionEntryRow } from "@tangow/db";
import {
  cancelRunsInTransaction,
  createThreadMessageInTransaction,
  ENTRY_ON_CHAIN,
  isAgentQuestion,
  isPrimaryBot,
  latestRunAsk,
  resumeAskWithComposerTextInTransaction,
  runsOfMessage,
  sessionEntryFromRow,
  threadEntryByNonce,
  threadEventSeq,
} from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { z } from "zod";
import type { RouterDeps } from "../router.js";
import { snapshotRunComputers, stopRunComputers } from "../thread-target.js";
import type { ToolContext } from "./memory.js";
import { knownSecrets, ToolError } from "./memory.js";
import type { turn } from "./schemas.js";

export type ChatDeps = Pick<RouterDeps, "events" | "jobs" | "sandbox" | "sessionLog">;
export type ChatAccess = ChatDeps & {
  grantId: string;
  name: string;
  authorized: () => Promise<boolean>;
};
type Chat = ToolContext & ChatAccess;
type Turn = z.output<typeof turn>;

const busy = () => new ToolError("busy");
const unknownRun = () => new ToolError("Unknown run.");
const owns = (ctx: Chat, run: { trigger: string; clientNonce: string | null }) =>
  run.trigger === "external_agent" && run.clientNonce?.startsWith(`mcp:${ctx.grantId}:`);

export async function sendMessage(
  ctx: Chat,
  { text, requestId }: { text: string; requestId: string },
): Promise<Turn> {
  const { prisma } = ctx.memory;
  const userId = ctx.actor.userId;
  const clientNonce = `mcp:${ctx.grantId}:${requestId}`;
  const agent = { name: ctx.name };
  const sent = await prisma.$transaction(async (tx) => {
    const bot = await tx.bot.findFirst({
      where: {
        userId,
        primaryFor: { id: userId },
        archivedAt: null,
        space: { deletingAt: null, memberships: { some: { userId } } },
      },
      select: { id: true, spaceId: true, thread: { select: { id: true } } },
    });
    if (bot?.thread)
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${bot.thread.id} FOR UPDATE`;
    const replay = await threadEntryByNonce(tx, { userId }, clientNonce);
    if (replay) {
      const first =
        replay.type === "user.message" && replay.payload.agent
          ? replay.payload.blocks[0]
          : undefined;
      if (first?.kind !== "text" || first.text !== text)
        throw new ToolError("This requestId already has different text.");
      const { created, answered } = await runsOfMessage(tx, replay);
      const run = created[0] ?? answered[0];
      if (!run || !owns(ctx, run)) throw unknownRun();
      return { runId: run.id };
    }
    if (!bot?.thread) throw new ToolError("Choose a primary bot in Tangow first.");
    const threadId = bot.thread.id;
    const scope = { threadId, spaceId: bot.spaceId, botId: bot.id, userId };
    const active = await tx.run.findMany({
      // A background helper works beside the conversation, so it does not make it busy.
      where: { threadId, parentRunId: null, status: { in: [...ACTIVE_RUN_STATUSES] } },
      select: { id: true, trigger: true, clientNonce: true, status: true },
    });
    const waiting = active[0];
    if (
      waiting &&
      (active.length !== 1 || waiting.status !== "waiting_input" || !owns(ctx, waiting))
    )
      throw busy();

    const message = await createThreadMessageInTransaction(tx, {
      threadId,
      role: "user",
      source: "channel",
      agent,
      blocks: [{ kind: "text", text }],
      clientNonce,
    });
    const runId = waiting?.id ?? randomUUID();
    if (waiting) {
      const answer = await resumeAskWithComposerTextInTransaction(tx, {
        ...scope,
        runId,
        text,
        agent,
      });
      if (!answer.resolvable) throw busy();
    } else {
      const task = await tx.task.create({
        data: { ...scope, prompt: renderExternalAgentMessage(agent, text), status: "queued" },
      });
      await tx.run.create({
        data: {
          ...scope,
          id: runId,
          externalAgentRunId: runId,
          taskId: task.id,
          status: "queued",
          trigger: "external_agent",
          clientNonce,
          sourceMessageId: message.id,
        },
      });
    }
    return { runId, threadId, seq: await threadEventSeq(tx, threadId) };
  });
  if (sent.threadId) {
    await Promise.all([
      ctx.events
        .notify(sent.threadId, sent.seq)
        .catch((error) => getLogger().error("chat notification", error)),
      ctx.jobs
        .enqueue(runContinueJob(sent.runId))
        .catch((error) => getLogger().error("chat enqueue", error)),
    ]);
  }
  return readTurn(ctx, sent.runId);
}

async function family(db: Prisma.TransactionClient, ctx: Chat, runId: string) {
  const runs = await db.run.findMany({
    where: { externalAgentRunId: runId, userId: ctx.actor.userId },
    select: {
      id: true,
      taskId: true,
      parentRunId: true,
      botId: true,
      spaceId: true,
      checkpoint: true,
      threadId: true,
      trigger: true,
      clientNonce: true,
      status: true,
      botOutcomeReturnedAt: true,
      externalAgentStoppedAt: true,
      sourceMessage: { select: { payload: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  const root = runs.find((run) => run.id === runId);
  if (!root || !owns(ctx, root)) throw unknownRun();
  return { runs, root };
}

async function pending(
  ctx: Chat,
  run: { id: string; botId: string; status: string },
  rootId: string,
  clean: (s: string) => string,
): Promise<Turn["pending"]> {
  const app = { answerWith: "tangow_app" as const, text: "Waiting for the person in Tangow." };
  if (run.status === "waiting_takeover") return { ...app, kind: "takeover" };
  const card = await latestRunAsk(ctx.memory.prisma, run.id);
  if (card && isSecretAskBlock(card.block)) return { ...app, kind: "secret" };
  if (!card || !isAgentQuestion(card.block)) return { ...app, kind: "approval" };
  const question = card.block.questions?.[0]?.question ?? card.block.text;
  return {
    kind: "question",
    text: clean(question),
    answerWith:
      run.id === rootId && (await isPrimaryBot(ctx.memory.prisma, run.botId))
        ? "send_message"
        : "tangow_app",
  };
}

function activeRun(run: { status: string }) {
  return ACTIVE_RUN_STATUSES.some((status) => status === run.status);
}

type Family = Awaited<ReturnType<typeof family>>;
type FamilyRun = Family["root"];

function pendingReturn(run: FamilyRun) {
  const intent = (run.sourceMessage?.payload as { intent?: string } | undefined)?.intent;
  return (
    run.trigger === "bot_message" &&
    !run.botOutcomeReturnedAt &&
    (run.status === "completed" || run.status === "failed") &&
    (intent === "request" || intent === "question")
  );
}

function turnStatus({ runs, root }: Family): { state: Turn["state"]; waiting?: FamilyRun } {
  if (root.externalAgentStoppedAt) return { state: "stopped" };
  const waiting = runs.find(
    (run) =>
      run.trigger !== "helper" &&
      (run.status === "waiting_input" || run.status === "waiting_takeover"),
  );
  if (waiting) return { state: "waiting", waiting };
  // A delegate commits its result before the return delivery queues the next bot.
  if (runs.some((run) => activeRun(run) || pendingReturn(run))) return { state: "working" };
  // A delegate's outcome comes back as another turn in the original conversation.
  const last = runs.findLast((run) => !run.parentRunId && run.threadId === root.threadId);
  if (last?.status === "cancelled") return { state: "stopped" };
  if (last?.status === "failed") return { state: "failed" };
  return { state: "done" };
}

async function readTurn(ctx: Chat, runId: string, deadline?: number): Promise<Turn> {
  const { prisma } = ctx.memory;
  let request = await family(prisma, ctx, runId);
  let status = turnStatus(request);
  // A delegate may be in a different thread, and revocation produces no thread event.
  while (deadline && status.state === "working" && deadline > Date.now()) {
    await delay(Math.min(1000, deadline - Date.now()), undefined, { signal: ctx.signal });
    if (!(await ctx.authorized())) throw new ToolError("Authorization required.");
    request = await family(prisma, ctx, runId);
    status = turnStatus(request);
  }
  ctx.signal.throwIfAborted();
  const clean = secretRedactor(await knownSecrets(ctx));
  const rows = await prisma.$queryRaw<SessionEntryRow[]>`
    SELECT e.* FROM session_entries e JOIN sessions s ON s.id = e."sessionId"
    WHERE e."runId" = ANY(${request.runs.map((run) => run.id)}::text[]) AND s.kind = 'thread'
      AND e.type = 'assistant.text' AND e.payload ->> 'toPerson' = 'true' AND ${ENTRY_ON_CHAIN}
    ORDER BY e."createdAt", e.seq`;
  const messages = rows.flatMap((row) => {
    const entry = sessionEntryFromRow(row);
    if (entry.type !== "assistant.text") return [];
    const text = entry.payload.blocks
      .flatMap((block) => (block.kind === "text" ? [block.text] : []))
      .join("\n\n");
    return text ? [{ text: clean(text), at: entry.ts }] : [];
  });
  const card = status.waiting && (await pending(ctx, status.waiting, runId, clean));
  return { runId, state: status.state, messages, ...(card ? { pending: card } : {}) };
}

export async function waitForReply(ctx: Chat, runId: string) {
  return readTurn(ctx, runId, Date.now() + 45_000);
}

export async function stopWork(ctx: Chat, runId: string): Promise<Turn> {
  const { prisma } = ctx.memory;
  const stopped = await prisma.$transaction(async (tx) => {
    // Lock threads before the root, in delivery order. If a delegation committed to a new
    // thread in the meantime, release the locks and include it in the ordered set.
    const threads = (await family(tx, ctx, runId)).runs.map((run) => run.threadId);
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ANY(${threads}::text[]) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM runs WHERE id = ${runId} FOR UPDATE`;
    const { runs } = await family(tx, ctx, runId);
    if (runs.some((run) => !threads.includes(run.threadId))) return null;
    const active = runs.filter(activeRun);
    const returns = runs.filter(pendingReturn);
    const now = new Date();
    if (active.length || returns.length) {
      await tx.run.update({ where: { id: runId }, data: { externalAgentStoppedAt: now } });
    }
    await cancelRunsInTransaction(tx, active, now);
    if (returns.length) {
      await tx.run.updateMany({
        where: { id: { in: returns.map((run) => run.id) }, botOutcomeReturnedAt: null },
        data: { botOutcomeReturnedAt: now },
      });
    }
    const work = [];
    for (const spaceId of new Set(active.map((run) => run.spaceId))) {
      const group = active.filter((run) => run.spaceId === spaceId);
      work.push({ spaceId, snapshot: await snapshotRunComputers(tx, group) });
    }
    return { active, work };
  });
  if (!stopped) return stopWork(ctx, runId);
  const runIds = stopped.active.map((run) => run.id);
  await Promise.all(runIds.map((id) => ctx.jobs.cancel(runJobKey(id)).catch(() => undefined)));
  for (const threadId of new Set(stopped.active.map((run) => run.threadId))) {
    await ctx.events
      .notify(threadId, await threadEventSeq(prisma, threadId))
      .catch((error) => getLogger().error("chat stop notification", error));
  }
  for (const { spaceId, snapshot } of stopped.work)
    await stopRunComputers(
      { prisma, sandbox: ctx.sandbox, events: ctx.events },
      { ...ctx.actor, spaceId },
      snapshot,
    );
  await settleCancelledRunCards({ ...ctx, prisma }, runIds);
  return readTurn(ctx, runId);
}
