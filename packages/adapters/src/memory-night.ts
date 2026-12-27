import { randomUUID } from "node:crypto";
import type { AgentRunRequest, JobPublisher } from "@tangow/adapter-kit";
import { isValidTimezone, nextCronDate, secretRedactor } from "@tangow/core";
import type { PrismaClient, SessionEntry } from "@tangow/db";
import {
  activeMemories,
  blocksOf,
  botMessages,
  ENTRY_ON_CHAIN,
  hiddenPeerRunIds,
  isMemoryStarter,
  memoryLevel,
  Prisma,
  personMessage,
} from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { localIso } from "./current-time.js";
import type { HarnessDeps } from "./harness-registry.js";
import { agentModelChoice, bindHarnesses, memberModelSelect } from "./harness-registry.js";
import { ModelCallRuntime } from "./model-call-runtime.js";
import { classifyModelRoute } from "./model-route-classification.js";
import { nightPi } from "./night-pi.js";
import { nightActions, nightGoal, nightTools } from "./night-tools.js";

const key = (userId: string) => `memory.night:${userId}`;
type Jobs = { prisma: PrismaClient; jobs: JobPublisher };

export async function setDreamOn({ prisma, jobs }: Jobs, userId: string, dreamOn: boolean) {
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { dreamOn } });
    if (!dreamOn) await tx.memory.deleteMany({ where: { userId, hiddenAt: { not: null } } });
  });
  if (dreamOn)
    await jobs.enqueue({ name: "memory.night", payload: { userId }, replaceKey: key(userId) });
  else await jobs.cancel(key(userId));
}

// The elected reconciler runs every 30 seconds. Like routines, queue slightly ahead of time.
export async function scheduleMemoryNights({ prisma, jobs }: Jobs, now = new Date()) {
  const people = await prisma.user.findMany({
    where: { dreamOn: true },
    select: { id: true, timezone: true },
  });
  for (const { id: userId, timezone } of people) {
    const availableAt = nextCronDate("0 3 * * *", now, timezone ?? "UTC");
    if (+availableAt - +now <= 60_000)
      await jobs.enqueue({
        name: "memory.night",
        payload: { userId },
        replaceKey: key(userId),
        availableAt,
      });
  }
}

type Conversation = { userId: string; sessionId: string };
type Message = Pick<SessionEntry, "id" | "seq" | "payload" | "createdAt" | "runId"> & {
  author: string;
  replyTo: string | null;
};
async function messages(
  db: PrismaClient,
  scope: Conversation,
  where: Prisma.Sql,
  limit: number,
  earlier = false,
) {
  const rows: Message[] = [];
  for (let offset = 0; rows.length < limit; offset += limit) {
    const page = await db.$queryRaw<Message[]>`
      SELECT e.id, e.seq, e.payload, e."createdAt", e.payload->'replyTo'->>'entryId' AS "replyTo",
        CASE WHEN e.type = 'assistant.text' AND e.payload->>'toPerson' = 'true'
          THEN NULL ELSE e."runId" END AS "runId",
        CASE WHEN ${personMessage} THEN 'person' WHEN e.type = 'user.message' THEN 'external' ELSE 'bot' END AS author
      ${botMessages(scope.userId, [])}
        AND e."sessionId" = ${scope.sessionId} AND ${where} AND ${ENTRY_ON_CHAIN}
      ORDER BY e.seq ${earlier ? Prisma.sql`DESC` : Prisma.sql`ASC`} LIMIT ${limit} OFFSET ${offset}`;
    const hidden = await hiddenPeerRunIds(
      db,
      page.flatMap((row) => row.runId ?? []),
    );
    rows.push(...page.filter((row) => !row.runId || !hidden.has(row.runId)));
    if (page.length < limit) break;
  }
  return rows.slice(0, limit);
}

const privateBot = (userId: string) => ({
  userId,
  visibility: "private",
  archivedAt: null,
  space: { deletingAt: null, memberships: { some: { userId } } },
});
type NightDeps = HarnessDeps & { shutdownSignal?: AbortSignal };
type Deleted = { id: string; spaceId: string | null; text: string };

async function dream(
  deps: NightDeps,
  userId: string,
  botId: string,
  timezone: string,
  now: Date,
  deleted: Deleted[],
) {
  const { prisma } = deps;
  const bot = await prisma.bot.findFirst({
    where: { ...privateBot(userId), id: botId },
    include: {
      thread: true,
      space: {
        select: { name: true, memberships: { where: { userId }, select: memberModelSelect } },
      },
    },
  });
  if (!bot?.thread || bot.thread.userId !== userId || bot.thread.spaceId !== bot.spaceId) return;
  const {
    spaceId,
    thread: { id: threadId, sessionId, dreamedSeq },
  } = bot;
  const scope = { userId, spaceId, botId, threadId, sessionId };
  const target = { userId, spaceId, botId };
  const [note, hidden, head] = await Promise.all([
    prisma.memoryDocument.findFirst({ where: { ...target, scope: "bot", path: "MEMORY.md" } }),
    prisma.memory.findMany({
      where: { ...target, hiddenAt: { not: null } },
      select: { id: true, text: true },
    }),
    prisma.sessionEntry.aggregate({ where: { sessionId }, _max: { seq: true } }),
  ]);
  const end = head._max.seq ?? -1;
  const oldNote =
    note?.content.trim() && !isMemoryStarter(note.content, "bot", bot.name)
      ? note.content
      : undefined;
  const since =
    dreamedSeq === null
      ? Prisma.sql`e."createdAt" >= ${new Date(+now - 7 * 86400000)}`
      : Prisma.sql`e.seq > ${dreamedSeq}`;
  const batch = await messages(prisma, scope, Prisma.sql`${since} AND e.seq <= ${end}`, 50);
  const excluded = [
    ...hidden,
    ...deleted.filter((row) => row.spaceId === null || row.spaceId === spaceId),
  ];
  if (!batch.length && !(oldNote && dreamedSeq === null) && !excluded.length) return;
  const through = batch.at(-1)?.seq ?? end;
  const contextRows =
    dreamedSeq === null
      ? []
      : (await messages(prisma, scope, Prisma.sql`e.seq <= ${dreamedSeq}`, 4, true)).reverse();
  const memories = await prisma.memory.findMany({
    where: {
      OR: [
        activeMemories(scope, { scope: "bot", botId }),
        activeMemories(scope, { scope: "space" }),
        activeMemories(scope, { scope: "user" }),
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const date = (d: Date) => localIso(d, timezone).slice(0, 10);
  const project = (row: Message) => ({
    id: row.id,
    date: date(row.createdAt),
    author: row.author,
    text: blocksOf(row)
      .flatMap((b) => (b.kind === "text" ? [b.text] : []))
      .join("\n"),
    replyTo: row.replyTo ?? undefined,
  });
  const prompt = JSON.stringify({
    today: date(now),
    space: bot.space.name,
    bot: bot.name,
    memories: memories.map((row) => ({
      id: row.id,
      about: memoryLevel(row),
      date: date(row.createdAt),
      text: row.text,
    })),
    oldNote,
    alreadyRead: contextRows.map(project),
    messages: batch.map(project),
    deleted: excluded.map((row) => row.text),
  });
  const runId = randomUUID();
  const signal = deps.shutdownSignal ?? new AbortController().signal;
  const context = { ...scope, runId, traceId: runId, operationId: runId, signal };
  const choice = agentModelChoice(userId, bot.space.memberships[0], bot);
  // A missing fixed connection must never send private history to a different model.
  const { transport, loadModel } = bindHarnesses(deps)(
    choice.harness === "pi-native" && choice.model
      ? { ...choice, source: "snapshot", mode: "fixed", model: choice.model }
      : choice,
  );
  const prepare = await loadModel(scope);
  const secrets: string[] = [];
  const selected = await prepare({
    hasImages: false,
    secrets,
    classify: async (provider) =>
      classifyModelRoute({
        provider: provider ?? (await deps.decisionProviders?.resolve(spaceId, userId)) ?? undefined,
        request: nightGoal,
        context,
        recentTurns: [],
        hasImages: false,
        secrets,
      }),
  });
  if ("error" in selected) throw new Error(selected.error);
  const actions = nightActions(prisma, { ...scope, through, revision: note?.revision }, signal);
  const request: AgentRunRequest = {
    runId,
    botId,
    threadId,
    model: selected.model,
    secrets,
    instructions: nightGoal,
    history: [],
    prompt: secretRedactor(secrets)(prompt),
    tools: nightTools,
    executeTool: actions.executeTool,
  };
  const started = Date.now();
  let done = false,
    inputTokens = 0,
    outputTokens = 0;
  try {
    const events =
      choice.harness === "pi-native" && transport.runtime instanceof ModelCallRuntime
        ? nightPi(request, signal)
        : transport.runtime.run(request, context);
    for await (const event of events) {
      if (event.type === "done") done = true;
      if (event.type !== "usage") continue;
      inputTokens += event.inputTokens;
      outputTokens += event.outputTokens;
      await prisma.usageRecord.create({
        data: {
          ...target,
          provider: event.provider,
          model: event.model,
          category: "night",
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
        },
      });
    }
    await actions.finish();
    signal.throwIfAborted();
    if (!done) throw new Error("Incomplete memory run");
    await prisma.$transaction([
      prisma.thread.update({ where: { id: threadId }, data: { dreamedSeq: through } }),
      prisma.memory.deleteMany({
        where: { ...target, id: { in: hidden.map((row) => row.id) }, hiddenAt: { not: null } },
      }),
    ]);
  } finally {
    getLogger().info("memory.night.run", {
      runId,
      botId,
      durationMs: Date.now() - started,
      inputTokens,
      outputTokens,
      done,
    });
  }
}

export async function memoryNight(deps: NightDeps, userId: string, now = new Date()) {
  const { prisma } = deps;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { dreamOn: true, timezone: true },
  });
  if (!user?.dreamOn) return;
  const timezone = user.timezone && isValidTimezone(user.timezone) ? user.timezone : "UTC";
  const bots = await prisma.bot.findMany({
    where: privateBot(userId),
    select: { id: true },
    orderBy: { id: "asc" },
  });
  // Personal deletions are shared by one sweep. An offline bot cannot hold them indefinitely.
  const deleted = await prisma.memory.findMany({
    where: { userId, botId: null, hiddenAt: { not: null } },
    select: { id: true, spaceId: true, text: true },
  });
  for (const { id } of bots) {
    deps.shutdownSignal?.throwIfAborted();
    try {
      await dream(deps, userId, id, timezone, now, deleted);
    } catch (error) {
      deps.shutdownSignal?.throwIfAborted();
      getLogger().warn("memory.night.failed", {
        botId: id,
        error: error instanceof Error ? error.name : "Unknown",
      });
    }
  }
  if (deleted.length)
    await prisma.memory.deleteMany({
      where: { userId, id: { in: deleted.map((row) => row.id) }, hiddenAt: { not: null } },
    });
}
