import { createHash, randomUUID } from "node:crypto";
import { aborted } from "node:util";
import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntimeEvent,
  ConnectorProvider,
  JobPublisher,
} from "@tangow/adapter-kit";
import { AskBlock, ChoiceBlock, FactualRunRecapSchema } from "@tangow/contracts";
import {
  blocksToAgentHistoryText,
  isValidTimezone,
  nextCronDate,
  secretRedactor,
} from "@tangow/core";
import type { PrismaClient, SessionEntry } from "@tangow/db";
import {
  activeMemories,
  activeMemory,
  blocksOf,
  channelPersonMessage,
  ENTRY_ON_CHAIN,
  groupThreadPeople,
  hiddenPeerRunIds,
  isMemoryStarter,
  MESSAGE_ENTRY_TYPES,
  memoryLevel,
  nightApps,
  nightThreads,
  Prisma,
  personMessage,
  personSpaces,
  readableMemoryGroups,
  visibleObservations,
  voiceAuthor,
} from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { localIso } from "./current-time.js";
import type { HarnessDeps } from "./harness-registry.js";
import { agentModelChoice, memberModelSelect } from "./harness-registry.js";
import { localMemoryOnly, memoryLabels } from "./memory-tools.js";
import { ModelCallRuntime } from "./model-call-runtime.js";
import { insightReview } from "./night-insights.js";
import { nightPi } from "./night-pi.js";
import { nightReads } from "./night-reads.js";
import { channelReview, nightActions, nightGoal, nightTools, tidyReview } from "./night-tools.js";
import { ModelSignInError } from "./pi-oauth.js";
import { memoryHarness, memoryModel, remoteMemoryBots } from "./recall-scope.js";

const key = (userId: string) => `memory.night:${userId}`;
type Jobs = { prisma: PrismaClient; jobs: JobPublisher };

export async function setDreamOn({ prisma, jobs }: Jobs, userId: string, dreamOn: boolean) {
  if (dreamOn) {
    // Claim activation or retry once, even when two devices submit it together.
    const { count } = await prisma.user.updateMany({
      where: {
        id: userId,
        OR: [{ dreamOn: false }, { nightStartedAt: null }, { nightEndedAt: { not: null } }],
      },
      data: {
        dreamOn,
        nightStartedAt: new Date(),
        nightEndedAt: null,
        nightFailed: false,
        nightFailedBotIds: [],
      },
    });
    if (!count) return;
    try {
      await jobs.enqueue({ name: "memory.night", payload: { userId }, replaceKey: key(userId) });
    } catch (error) {
      await prisma.user.update({
        where: { id: userId },
        data: { nightEndedAt: new Date(), nightFailed: true },
      });
      throw error;
    }
  } else {
    // A later opt-in can enqueue as soon as the transaction commits.
    await jobs.cancel(key(userId));
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { dreamOn } });
      await tx.memory.deleteMany({ where: { group: { userId }, endedAt: { not: null } } });
      await tx.appJournal.deleteMany({ where: { userId } });
      await tx.observation.deleteMany({ where: { userId, dismissedAt: { not: null } } });
      await tx.memory.deleteMany({ where: { userId, hiddenAt: { not: null } } });
    });
  }
}

// Keep the next local 3am queued across worker downtime.
export async function scheduleMemoryNights({ prisma, jobs }: Jobs, now = new Date()) {
  await prisma.memory.deleteMany({
    where: { groupId: { not: null }, endedAt: { lt: new Date(+now - 30 * day) } },
  });
  const people = await prisma.user.findMany({
    where: { dreamOn: true },
    select: { id: true, timezone: true },
  });
  for (const { id: userId, timezone } of people) {
    const availableAt = nextCronDate("0 3 * * *", now, timezone ?? "UTC");
    await jobs.enqueue({
      name: "memory.night",
      payload: { userId },
      replaceKey: key(userId),
      availableAt,
    });
  }
}

type Conversation = { userId: string; sessionId: string } & (
  | { botId: string }
  | { groupId: string; people: Map<string, string> }
);
type Message = Pick<SessionEntry, "id" | "seq" | "type" | "payload" | "createdAt" | "runId"> & {
  author: string;
  voiceAuthor: string | null;
  authorId: string;
  name?: string;
  replyTo: string | null;
  quote: string | null;
};

function choiceText(block: ReturnType<typeof ChoiceBlock.parse>) {
  return [block.question, ...block.options.map((o) => `${o.letter}. ${o.label}`)].join("\n");
}

function messageText(row: Message) {
  const payload = row.payload as Prisma.JsonObject;
  switch (row.type) {
    case "run.recap": {
      const recap = FactualRunRecapSchema.safeParse(payload.recap);
      if (!recap.success || recap.data.state !== "available") return;
      const { results = [], decisions = [], limits = [] } = recap.data.facts;
      return [...results, ...decisions, ...limits].join("\n");
    }
    case "routine.finished":
      return typeof payload.result === "string" && payload.result.trim()
        ? payload.result
        : undefined;
    case "assistant.ask": {
      const block = AskBlock.parse(payload.block);
      return [blocksToAgentHistoryText([block]), ...(block.actions ?? []).map((a) => a.label)].join(
        "\n",
      );
    }
    case "assistant.choice": {
      return choiceText(ChoiceBlock.parse(payload.block));
    }
    default:
      return blocksOf(row)
        .flatMap((b) =>
          b.kind === "text"
            ? [b.text]
            : b.kind === "choice" && row.type === "bot.text"
              ? [choiceText(b)]
              : [],
        )
        .join("\n");
  }
}

async function messages(
  db: PrismaClient,
  scope: Conversation,
  where: Prisma.Sql,
  limit: number,
  earlier = false,
) {
  const channel = "groupId" in scope;
  const thread = channel
    ? Prisma.sql`t."groupId" = ${scope.groupId} AND EXISTS (
        ${readableMemoryGroups(scope.userId)} AND g.id = t."groupId")`
    : Prisma.sql`COALESCE(t."botId", t."memberBotId") = ${scope.botId}`;
  const rows: (Message & { text: string })[] = [];
  for (let offset = 0; rows.length < limit; offset += limit) {
    const page = await db.$queryRaw<Message[]>`
      SELECT e.id, e.seq, e.type, e.payload, ${voiceAuthor} AS "voiceAuthor", e."createdAt",
        e.payload->'replyTo'->>'entryId' AS "replyTo", e.payload->'replyTo'->>'quote' AS quote,
        CASE WHEN e.type = 'assistant.text' AND e.payload->>'toPerson' = 'true'
          THEN NULL ELSE e."runId" END AS "runId",
        COALESCE(e.payload->>'authorId', t."userId") AS "authorId", b.name,
        CASE WHEN ${channel ? channelPersonMessage : personMessage} THEN 'person' WHEN e.type = 'user.message' THEN 'external' ELSE 'bot' END AS author
      FROM session_entries e JOIN threads t ON t."sessionId" = e."sessionId"
      LEFT JOIN bots b ON b.id = e."botId"
      WHERE t."userId" = ${scope.userId} AND ${thread} AND e."sessionId" = ${scope.sessionId}
        AND (e.type IN ${MESSAGE_ENTRY_TYPES} OR e.type IN ('assistant.ask', 'assistant.choice', 'routine.finished')
          ${channel ? Prisma.empty : Prisma.sql`OR (e.type = 'run.recap' AND e."botId" = ${scope.botId})`})
        AND ${where} AND ${ENTRY_ON_CHAIN}
      ORDER BY e.seq ${earlier ? Prisma.sql`DESC` : Prisma.sql`ASC`} LIMIT ${limit} OFFSET ${offset}`;
    const hidden = await hiddenPeerRunIds(
      db,
      page.flatMap((row) => row.runId ?? []),
    );
    for (const row of page) {
      if (row.runId && hidden.has(row.runId)) continue;
      if (row.voiceAuthor) {
        row.author = row.voiceAuthor;
        row.name = undefined;
      } else if (!channel || row.author === "external") row.name = undefined;
      else if (row.author === "person") row.name = scope.people.get(row.authorId);
      const text = messageText(row);
      if (text !== undefined) rows.push({ ...row, text });
    }
    if (page.length < limit) break;
  }
  return rows.slice(0, limit);
}

const privateBot = (userId: string) => ({
  userId,
  visibility: "private",
  archivedAt: null,
  space: {
    deletingAt: null,
    memberships: { some: { userId, member: { user: { dreamOn: true } } } },
  },
});
type NightDeps = HarnessDeps & { connector?: ConnectorProvider; shutdownSignal?: AbortSignal };
type Deleted = { botId: string | null; spaceId: string | null; text: string };

function appliesTo(row: Deleted, bot: { id: string; spaceId: string }) {
  return row.botId ? row.botId === bot.id : !row.spaceId || row.spaceId === bot.spaceId;
}

const messageLimit = 50;
const characterLimit = 100_000;

async function nightBot(prisma: PrismaClient, userId: string, botId: string, primary = false) {
  const include = {
    space: {
      select: { name: true, memberships: { where: { userId }, select: memberModelSelect } },
    },
  };
  const thread = await prisma.thread.findFirst({
    where: {
      ...nightThreads(userId, botId),
      bot: primary ? { visibility: "private", primaryFor: { id: userId } } : undefined,
    },
    include: { bot: { include }, memberBot: { include } },
  });
  const bot = thread?.bot ?? thread?.memberBot;
  if (!bot || !thread || thread.spaceId !== bot.spaceId) return null;
  return { ...bot, thread };
}

async function nightBatch(
  prisma: PrismaClient,
  scope: Conversation,
  dreamedSeq: number | null,
  end: number,
  timezone: string,
  now: Date,
) {
  const since =
    dreamedSeq === null && "botId" in scope
      ? Prisma.sql`e."createdAt" >= ${new Date(+now - 7 * 86400000)}`
      : Prisma.sql`e.seq > ${dreamedSeq ?? -1}`;
  // One extra visible message distinguishes a full last batch from a backlog.
  const page = await messages(
    prisma,
    scope,
    Prisma.sql`${since} AND e.seq <= ${end}`,
    messageLimit + 1,
  );
  const date = (d: Date) => localIso(d, timezone).slice(0, 10);
  const project = (row: Message & { text: string }) => ({
    id: row.id,
    date: date(row.createdAt),
    author: row.author,
    voice: row.voiceAuthor ? true : undefined,
    name: row.name,
    text: row.text,
    quote: row.quote ?? undefined,
    replyTo: row.replyTo ?? undefined,
  });
  let remaining = characterLimit;
  const batch = [];
  for (const row of page) {
    if (!remaining || batch.length === messageLimit) break;
    const message = project(row);
    if (batch.length && message.text.length + (message.quote?.length ?? 0) > remaining) break;
    message.text = message.text.slice(0, remaining);
    remaining -= message.text.length;
    message.quote = message.quote?.slice(0, remaining);
    remaining -= message.quote?.length ?? 0;
    batch.push(message);
  }
  const through = page[batch.length - 1]?.seq ?? end;
  const alreadyRead = [];
  if (batch.length && dreamedSeq !== null && remaining) {
    const earlier = await messages(prisma, scope, Prisma.sql`e.seq <= ${dreamedSeq}`, 4, true);
    for (const row of earlier) {
      const message = project(row);
      const size = message.text.length + (message.quote?.length ?? 0);
      if (size > remaining) break;
      remaining -= size;
      alreadyRead.unshift(message);
    }
  }
  return { batch, through, date, alreadyRead, finished: batch.length === page.length };
}

/** True when this bot has no unread batch left in tonight’s snapshot. */
async function dream(
  deps: NightDeps,
  userId: string,
  botId: string,
  timezone: string,
  now: Date,
  deleted: Deleted[],
  end: number,
) {
  const { prisma } = deps;
  const bot = await nightBot(prisma, userId, botId);
  if (!bot) return true;
  const {
    spaceId,
    thread: { id: threadId, sessionId, dreamedSeq },
  } = bot;
  const scope = { userId, spaceId, botId, threadId, sessionId };
  const target = { userId, spaceId, botId };
  const note = await prisma.memoryDocument.findFirst({
    where: { ...target, scope: "bot", path: "MEMORY.md" },
  });
  const oldNote =
    note?.content.trim() && !isMemoryStarter(note.content, "bot", bot.name)
      ? note.content
      : undefined;
  const page = await nightBatch(prisma, scope, dreamedSeq, end, timezone, now);
  const { batch, through, date, alreadyRead, finished } = page;
  if (!batch.length && !(oldNote && dreamedSeq === null)) return true;
  const own = bot.userId === userId;
  const rows = await prisma.memory.findMany({
    where: {
      // Keep account-wide facts out of member reviews, even those sourced from this thread.
      spaceId: own ? undefined : { not: null },
      OR: [
        activeMemories(scope, { scope: "bot", botId }),
        activeMemories(scope, { scope: "space" }),
        activeMemories(scope, { scope: "user" }),
        { userId, sourceThreadId: threadId, ...activeMemory },
        {
          userId,
          sourceThreadId: threadId,
          sourceMessageId: { in: batch.map((m) => m.id) },
          replacedById: { not: null },
        },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  // A correction made elsewhere can lose its chat link. Keep only the original
  // evidence for this batch, never an obsolete version of this bot's own facts.
  const memories = rows.filter((row) => !row.replacedById || !appliesTo(row, bot));
  const prompt = JSON.stringify({
    today: date(now),
    space: bot.space.name,
    bot: bot.name,
    memories: memories.map((row) => ({
      ...(appliesTo(row, bot)
        ? { id: row.id, about: memoryLevel(row) }
        : {
            about: row.botId ? "another bot" : "another space",
            alreadySavedFrom: row.sourceMessageId,
          }),
      date: date(row.createdAt),
      fromApp: row.seenIn.length ? true : undefined,
      text: row.text,
    })),
    oldNote,
    alreadyRead,
    messages: batch,
    deleted: deleted
      .filter((row) => (own || row.spaceId) && appliesTo(row, bot))
      .map((row) => row.text),
  });
  await runNight(deps, bot, {
    prompt,
    instructions: memories.some((row) => !appliesTo(row, bot))
      ? nightGoal +
        " Facts marked alreadySavedFrom were saved elsewhere from that message. Save nothing more about them from it, not even the old value or the change. When a later message changes one, save the new fact here."
      : nightGoal,
    tools: nightTools,
    actions: (signal) =>
      nightActions(
        prisma,
        { ...scope, ownerId: bot.userId, through, revision: note?.revision },
        signal,
      ),
  });
  await prisma.thread.updateMany({
    where: { id: threadId, ...nightThreads(userId, botId, spaceId) },
    data: { dreamedSeq: through },
  });
  return finished;
}

type NightReview = ReturnType<typeof tidyReview> & { prompt: string; localOnly?: boolean };

async function runNight(
  deps: NightDeps,
  bot: NonNullable<Awaited<ReturnType<typeof nightBot>>>,
  setup:
    | NightReview
    | ((context: AdapterContext, secrets: string[], contentLimit: number) => Promise<NightReview>),
) {
  const { prisma } = deps;
  const {
    id: botId,
    spaceId,
    thread: { id: threadId, sessionId, userId },
  } = bot;
  const target = { userId, spaceId, botId };
  const scope = { ...target, threadId, sessionId };
  const runId = randomUUID();
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(60 * 60_000),
    ...(deps.shutdownSignal ? [deps.shutdownSignal] : []),
  ]);
  let actions: ReturnType<NightReview["actions"]> | undefined;
  const started = Date.now();
  let done = false,
    inputTokens = 0,
    outputTokens = 0;
  const run = async () => {
    signal.throwIfAborted();
    const context = { ...scope, runId, traceId: runId, operationId: runId, signal };
    const choice = agentModelChoice(userId, bot.space.memberships[0], bot);
    const secrets: string[] = [];
    const selected = await memoryHarness(deps, scope, choice, secrets, signal);
    // A signed-out hosted model must not block the night model the person chose.
    if ("error" in selected && !selected.signedOut) throw new Error(selected.error);
    const parent = "error" in selected ? undefined : selected.model;
    if (typeof setup !== "function" && setup.localOnly && !(parent && localMemoryOnly(parent)))
      return;
    const preferred = await memoryModel("night", deps, scope, parent, selected.bindRun, secrets);
    signal.throwIfAborted();
    if (preferred === null) throw new Error("Unavailable night model");
    const active = preferred ?? selected;
    if ("error" in active) throw new ModelSignInError(active.error);
    const { model, runtime } = active;
    // Pi's night loop does not compact its context yet. The CLIs compact automatically.
    const contentLimit = runtime instanceof ModelCallRuntime ? 80_000 : 1_000_000;
    const review =
      typeof setup === "function" ? await setup(context, secrets, contentLimit) : setup;
    actions = review.actions(signal);
    signal.throwIfAborted();
    const request: AgentRunRequest = {
      runId,
      botId,
      threadId,
      model,
      secrets,
      instructions: review.instructions,
      history: [],
      prompt: secretRedactor(secrets)(review.prompt),
      tools: review.tools,
      executeTool: actions.executeTool,
    };
    async function record(event: AgentRuntimeEvent) {
      signal.throwIfAborted();
      if (event.type === "done") done = true;
      if (event.type !== "usage") return;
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
    if (runtime instanceof ModelCallRuntime) await nightPi(request, signal, record);
    else for await (const event of runtime.run(request, context)) await record(event);
  };
  try {
    await Promise.race([run(), aborted(signal, controller)]);
    signal.throwIfAborted();
    if (!actions) return false;
    await actions.finish();
    signal.throwIfAborted();
    if (!done) throw new Error("Incomplete memory run");
    return true;
  } finally {
    controller.abort();
    // Even when the runtime fails, drain any transaction already in progress before leaving.
    await actions?.finish().catch(() => {});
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

async function reviewChannels(
  deps: NightDeps,
  userId: string,
  primaryBotId: string,
  timezone: string,
  now: Date,
) {
  const { prisma } = deps;
  const readable = {
    userId,
    archivedAt: null,
    people: { some: { userId } },
    space: { deletingAt: null, memberships: { some: { userId } } },
  };
  const groups = await prisma.chatGroup.findMany({
    where: readable,
    select: {
      id: true,
      name: true,
      spaceId: true,
      thread: true,
      members: { where: { bot: { userId } }, select: { botId: true } },
    },
  });
  let failed = false;
  channels: for (const { id: groupId, name, spaceId, thread, members } of groups) {
    if (!thread) continue;
    deps.shutdownSignal?.throwIfAborted();
    try {
      const { id: threadId, sessionId } = thread;
      const head = await prisma.sessionEntry.aggregate({
        where: { sessionId },
        _max: { seq: true },
      });
      const end = head._max.seq ?? -1;
      const deletions = () => prisma.$queryRaw<{ id: string; text: string }[]>`
        WITH RECURSIVE deleted AS (
          SELECT id, text FROM memories WHERE "groupId" = ${groupId} AND "endedAt" IS NOT NULL
          UNION ALL
          SELECT m.id, m.text FROM memories m JOIN deleted d ON m."replacedById" = d.id
          WHERE m."groupId" = ${groupId}
        ) SELECT * FROM deleted`;
      const initial = await deletions();
      let cursor = thread.dreamedSeq;
      let finished = (cursor ?? -1) >= end;
      if (finished && !initial.length) continue;
      const authors = await groupThreadPeople(prisma, { groupId, sessionId });
      const people = new Map(authors.map((p) => [p.userId, p.name]));
      const ids = members.map(({ botId }) => botId);
      const localOnly =
        ids.length > 0 && !(await remoteMemoryBots(deps, userId, { id: { in: ids } })).length;
      const scope = { userId, sessionId, groupId, people };
      for (;;) {
        // Recheck access after each model call before committing progress or reading more.
        const bot = await nightBot(prisma, userId, primaryBotId, true);
        if (!bot) return failed;
        if (!(await prisma.chatGroup.count({ where: { ...readable, id: groupId } })))
          continue channels;
        if (cursor !== thread.dreamedSeq)
          await prisma.thread.update({ where: { id: threadId }, data: { dreamedSeq: cursor } });
        if (finished) break;
        const page = await nightBatch(prisma, scope, cursor, end, timezone, now);
        const { batch, through, date, alreadyRead } = page;
        if (!batch.length) break;
        const facts = await prisma.memory.findMany({
          where: activeMemories({ userId, spaceId }, { scope: "group", groupId }),
          select: { id: true, text: true, createdAt: true },
        });
        const deleted = cursor === thread.dreamedSeq ? initial : await deletions();
        const reviewed = await runNight(deps, bot, {
          localOnly,
          prompt: JSON.stringify({
            today: date(now),
            channel: name,
            memories: facts.map(({ id, text, createdAt }) => ({ id, text, date: date(createdAt) })),
            alreadyRead,
            messages: batch,
            deleted: deleted.map((row) => row.text),
          }),
          ...channelReview(prisma, { userId, spaceId, groupId, threadId, through }),
        });
        if (!reviewed) continue channels;
        cursor = through;
        finished = page.finished;
      }
      if (initial.length)
        await prisma.memory.deleteMany({
          where: { groupId, endedAt: { not: null }, id: { in: initial.map((row) => row.id) } },
        });
    } catch (error) {
      deps.shutdownSignal?.throwIfAborted();
      getLogger().warn("memory.night.channel.failed", {
        reason: error instanceof Error ? error.name : "Unknown",
      });
      failed = true;
    }
  }
  return failed;
}

async function sharedNight(deps: NightDeps, userId: string) {
  const { prisma } = deps;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { primaryBotId: true, tidiedHash: true },
  });
  if (!user?.primaryBotId) return;
  const primaryBotId = user.primaryBotId;
  const bot = await nightBot(prisma, userId, primaryBotId);
  if (!bot) return;
  const remote = await remoteMemoryBots(
    deps,
    userId,
    {
      ...privateBot(userId),
      thread: { userId },
    },
    primaryBotId,
  );
  const botIds = remote.map(({ id }) => id);
  if (!botIds.includes(primaryBotId)) return;
  const spaces = await personSpaces(prisma, userId);
  const choices = memoryLabels(spaces);
  const labels = new Map([...choices].map(([label, id]) => [id, label]));
  const candidates = await prisma.memory.findMany({
    where: {
      userId,
      AND: { OR: [activeMemory, { hiddenAt: { not: null } }] },
      OR: [
        { spaceId: null, botId: null },
        { spaceId: { in: [...labels.keys()] }, OR: [{ botId: null }, { botId: { in: botIds } }] },
      ],
    },
    select: {
      id: true,
      createdAt: true,
      text: true,
      hiddenAt: true,
      seenIn: true,
      spaceId: true,
      botId: true,
      bot: { select: { name: true, spaceId: true, thread: { select: { spaceId: true } } } },
    },
    orderBy: { id: "asc" },
  });
  const eligible = candidates.filter(
    ({ bot, spaceId }) => !bot || (bot.spaceId === spaceId && bot.thread?.spaceId === spaceId),
  );
  const rows = eligible.filter((row) => !row.hiddenAt);
  return { user, primaryBotId, bot, botIds, choices, labels, eligible, rows };
}

export async function tidyMemories(deps: NightDeps, userId: string) {
  const { prisma } = deps;
  const shared = await sharedNight(deps, userId);
  if (!shared) return;
  const { user, primaryBotId, bot, botIds, choices, labels, eligible, rows } = shared;
  const tidiedHash = createHash("sha256")
    .update(JSON.stringify(rows.map((r) => r.id)))
    .digest("hex");
  if (user.tidiedHash === tidiedHash) return;
  if (rows.length) {
    const bots = await prisma.$queryRaw<
      { id: string; name: string; spaceId: string; answersOthers: boolean }[]
    >`
      SELECT b.id, b.name, b."spaceId", (
        EXISTS (SELECT FROM messaging_identities WHERE "botId" = b.id)
        OR EXISTS (SELECT FROM external_conversations WHERE "botId" = b.id)
        OR EXISTS (SELECT FROM routines WHERE "botId" = b.id AND active AND ("webhookEnabled" OR "githubEnabled"))
        OR EXISTS (SELECT FROM agent_connections WHERE status = 'approved'
          AND b.id IN ("requesterBotId", "targetBotId"))
      ) AS "answersOthers" FROM bots b WHERE b.id = ANY(${botIds}::text[])`;
    const answersOthers = new Set(bots.filter((b) => b.answersOthers).map(({ id }) => id));
    const prompt = JSON.stringify({
      spaces: [...choices].map(([label, id]) => ({
        label,
        bots: bots.filter((b) => b.spaceId === id).map((b) => b.name),
      })),
      memories: rows.map((row) => ({
        id: row.id,
        date: row.createdAt,
        about: memoryLevel({ ...row, userId }),
        fromApp: row.seenIn.length ? true : undefined,
        bot: row.bot?.name,
        answersOthers: row.botId && answersOthers.has(row.botId) ? true : undefined,
        space: row.spaceId ? labels.get(row.spaceId) : undefined,
        text: row.text,
      })),
      deleted: eligible.filter((row) => row.hiddenAt).map((row) => row.text),
    });
    const sources = new Map(rows.map((row) => [row.id, row]));
    await runNight(deps, bot, {
      prompt,
      ...tidyReview(prisma, { userId, primaryBotId, sources }, choices),
    });
  }
  await prisma.user.updateMany({
    where: { id: userId, dreamOn: true, primaryBotId },
    data: { tidiedHash },
  });
}

const day = 86_400_000;

async function journalContext(
  prisma: PrismaClient,
  userId: string,
  primaryBotId: string,
  now: Date,
  { byId: labels, readable }: Awaited<ReturnType<typeof nightReads>>,
  contentLimit: number,
) {
  const visible = (await nightApps(prisma, userId)).filter((a) => a.nightRead && labels.has(a.id));
  const rows = await prisma.appJournal.findMany({
    where: {
      userId,
      user: { primaryBotId, dreamOn: true },
      appId: { in: visible.map((a) => a.id) },
      // Older journals are kept, but not read here.
      to: { gte: new Date(+now - 30 * day) },
    },
    select: { appId: true, from: true, to: true, text: true },
    orderBy: [{ to: "desc" }, { appId: "asc" }],
  });
  const latest = new Map<string, Date>();
  const journal = [];
  let remaining = Math.min(400_000, contentLimit) - 2;
  for (const { appId, from, to, text } of rows) {
    if (!latest.has(appId)) latest.set(appId, to);
    if (!text || to > now || remaining <= 0) continue;
    const entry = { app: labels.get(appId)!, from, to, text };
    remaining -= JSON.stringify(entry).length + (journal.length ? 1 : 0);
    if (remaining >= 0) journal.push(entry);
  }
  const priority = (id: string) => latest.get(id)?.getTime() ?? Number.MIN_SAFE_INTEGER;
  const windows = visible
    .filter(({ id }) => readable.has(id))
    .sort((a, b) => priority(a.id) - priority(b.id))
    .flatMap(({ id }) => {
      const last = latest.get(id);
      const from = new Date(last ? Math.max(+last, +now - 7 * day) : +now - day);
      return from < now ? [{ app: labels.get(id)!, from, to: now }] : [];
    });
  return { windows, journal: journal.reverse() };
}

async function reviewApps(
  deps: NightDeps,
  userId: string,
  now: Date,
  timezone: string,
  person: string,
) {
  const { prisma, connector } = deps;
  if (!connector) return;
  const counts = { tools: new Map<string, number>(), observations: 0, memories: 0 };
  let read: Set<string> | undefined;
  try {
    const enabled = (await nightApps(prisma, userId, (_, provider) => provider)).filter(
      (a) => a.nightRead,
    );
    if (!enabled.length) return;
    const shared = await sharedNight(deps, userId);
    if (!shared) return;
    const { bot, rows, choices, labels, eligible } = shared;
    const scope = { userId, botId: bot.id, spaceId: bot.spaceId, sessionId: bot.thread.sessionId };
    await runNight(deps, bot, async (context, secrets, contentLimit) => {
      const apps = await nightReads(deps, connector, context, secrets, enabled, contentLimit);
      read = apps.read;
      const { windows, journal } = await journalContext(
        prisma,
        userId,
        bot.id,
        now,
        apps,
        contentLimit,
      );
      const observations = await visibleObservations(prisma, userId);
      const dismissed = await prisma.observation.findMany({
        where: { userId, dismissedAt: { not: null } },
        select: { text: true },
      });
      const recent = await messages(prisma, scope, Prisma.sql`TRUE`, messageLimit, true);
      const history = recent.reverse().map(({ id, createdAt, author, voiceAuthor, text }) => ({
        id,
        date: createdAt,
        author,
        voice: voiceAuthor ? true : undefined,
        text: text.slice(0, 2000),
      }));
      const prompt = JSON.stringify({
        today: localIso(now, timezone),
        spaces: [...choices.keys()],
        apps: [...apps.labels.keys()],
        person,
        timezone,
        windows,
        journal,
        memories: rows.map((r) => ({
          id: r.id,
          text: r.text,
          date: r.createdAt,
          bot: r.bot?.name,
          space: r.spaceId ? labels.get(r.spaceId) : undefined,
          fromApp: r.seenIn.length > 0,
        })),
        observations: observations.map(({ id, text, firstSeenAt, lastSeenAt, seenIn }) => ({
          id,
          text,
          firstSeenAt,
          lastSeenAt,
          seenIn: seenIn.map((app) => apps.byId.get(app)),
        })),
        dismissed: dismissed.map((r) => r.text),
        deleted: eligible.filter((r) => r.hiddenAt).map((r) => r.text),
        messages: history,
      });
      return {
        prompt,
        ...insightReview(
          prisma,
          scope,
          now,
          apps,
          new Map(windows.map(({ app, from }) => [app, from])),
          new Set(journal.map((entry) => apps.labels.get(entry.app)!)),
          choices,
          observations,
          new Set(history.filter((m) => m.author === "person").map((m) => m.id)),
          new Set(rows.map((r) => r.id)),
          counts,
        ),
      };
    });
  } catch (error) {
    deps.shutdownSignal?.throwIfAborted();
    getLogger().warn("memory.night.apps.failed", {
      reason: error instanceof Error ? error.name : "Unknown",
    });
  } finally {
    if (read)
      getLogger().info("memory.night.apps", {
        tools: Object.fromEntries(counts.tools),
        appsRead: read.size,
        observations: counts.observations,
        memories: counts.memories,
      });
  }
}

export async function memoryNight(deps: NightDeps, userId: string, now = new Date()) {
  const { prisma } = deps;
  const [user] = await prisma.user.updateManyAndReturn({
    where: { id: userId, dreamOn: true },
    data: { nightStartedAt: now, nightEndedAt: null, nightFailed: false, nightFailedBotIds: [] },
    select: { timezone: true, name: true, primaryBotId: true },
  });
  if (!user) return;
  const timezone = user.timezone && isValidTimezone(user.timezone) ? user.timezone : "UTC";
  const threads = await prisma.thread.findMany({
    where: nightThreads(userId),
    select: { botId: true, memberBotId: true, spaceId: true, sessionId: true },
    orderBy: [{ botId: "asc" }, { memberBotId: "asc" }],
  });
  // Only purge deletions known at the start, even if the shared review sees newer ones.
  const deleted = await prisma.memory.findMany({
    where: { userId, hiddenAt: { not: null } },
    select: { id: true, botId: true, spaceId: true, text: true, hiddenAt: true },
  });
  const pending: { id: string; spaceId: string }[] = [];
  for (const thread of threads) {
    deps.shutdownSignal?.throwIfAborted();
    const botId = thread.botId ?? thread.memberBotId!;
    try {
      // Freeze the upper bound once per bot. Live replies belong to the next night.
      const head = await prisma.sessionEntry.aggregate({
        where: { sessionId: thread.sessionId },
        _max: { seq: true },
      });
      while (!(await dream(deps, userId, botId, timezone, now, deleted, head._max.seq ?? -1)))
        deps.shutdownSignal?.throwIfAborted();
    } catch (error) {
      deps.shutdownSignal?.throwIfAborted();
      getLogger().warn("memory.night.failed", {
        botId,
        reason: error instanceof Error ? error.name : "Unknown",
      });
      pending.push({ id: botId, spaceId: thread.spaceId });
    }
  }
  deps.shutdownSignal?.throwIfAborted();
  const channelFailed =
    !!user.primaryBotId && (await reviewChannels(deps, userId, user.primaryBotId, timezone, now));
  let tidyFailed = false;
  try {
    await tidyMemories(deps, userId);
  } catch (error) {
    deps.shutdownSignal?.throwIfAborted();
    getLogger().warn("memory.night.tidy.failed", {
      reason: error instanceof Error ? error.name : "Unknown",
    });
    tidyFailed = true;
  }
  await reviewApps(deps, userId, now, timezone, user.name);
  const cutoff = +now - 30 * day;
  // An unshared thread keeps its cursor. Keep its deletions too until review can resume.
  const botIds = deleted.flatMap((row) => row.botId ?? []);
  const paused = botIds.length
    ? await prisma.bot.findMany({
        where: {
          id: { in: botIds },
          userId: { not: userId },
          memberThreads: { none: nightThreads(userId) },
        },
        select: { id: true },
      })
    : [];
  const purge = deleted.filter(
    (row) =>
      +row.hiddenAt! < cutoff ||
      (!tidyFailed &&
        !paused.some((bot) => bot.id === row.botId) &&
        !pending.some((bot) => appliesTo(row, bot))),
  );
  if (purge.length) {
    // App facts can be rediscovered even after several corrections in chat.
    await prisma.$executeRaw`
      WITH RECURSIVE history(root, id, apps) AS (
        SELECT id, id, "seenIn" FROM memories
        WHERE "userId" = ${userId} AND "hiddenAt" IS NOT NULL
          AND id = ANY(${purge.map((row) => row.id)}::text[])
        UNION ALL
        SELECT h.root, m.id, m."seenIn" FROM memories m JOIN history h ON m."replacedById" = h.id
      )
      DELETE FROM memories WHERE id IN (
        SELECT root FROM history GROUP BY root HAVING bool_and(cardinality(apps) = 0)
      )`;
  }
  await prisma.observation.deleteMany({
    where: { userId, dismissedAt: null, lastSeenAt: { lt: new Date(cutoff) } },
  });
  deps.shutdownSignal?.throwIfAborted();
  await prisma.user.updateMany({
    where: { id: userId, nightStartedAt: now },
    data: {
      nightEndedAt: new Date(),
      nightFailed: channelFailed || tidyFailed || pending.length > 0,
      nightFailedBotIds: pending.map((bot) => bot.id),
    },
  });
}
