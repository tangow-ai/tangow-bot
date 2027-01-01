import type { MessageBlock, PendingItem, ReplyRequest } from "@tangow/contracts";
import { EntryId, ReplyQuestionSchema, SessionId } from "@tangow/contracts";
import { sharedWithFilter } from "./bot-sharing.js";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./client.js";
import { groupPersonSql } from "./groups.js";
import type { SessionEntryRow } from "./sessions.js";
import {
  appendSessionEntryInTransaction,
  askBlockOf,
  ENTRY_ON_CHAIN,
  sessionEntryFromRow,
} from "./sessions.js";

const runContext = {
  id: true,
  spaceId: true,
  bot: { select: { id: true, name: true, avatarCharacter: true } },
  thread: { select: { group: { select: { id: true, name: true } } } },
} as const;

function itemContext(run: Prisma.RunGetPayload<{ select: typeof runContext }>) {
  return {
    botId: run.bot.id,
    botName: run.bot.name,
    avatarCharacter: run.bot.avatarCharacter,
    groupId: run.thread.group?.id ?? null,
    groupName: run.thread.group?.name ?? null,
    runId: run.id,
  };
}

type QuestionScope = { userId: string; threadId: string; botId?: string; asBot?: boolean };

export async function openReplyQuestions(
  db: Prisma.TransactionClient,
  scope: QuestionScope | { userId: string; spaceIds: readonly string[] },
  entryId?: string,
) {
  const asBot = "asBot" in scope && scope.asBot;
  // Both ends must survive a rewind. Cutting the answer also cuts its resolution.
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      runId: string;
      sessionId: string;
      botId: string;
      createdAt: Date;
      request: unknown;
    }>
  >`
    WITH questions AS (
      SELECT e.id, e."runId", e."sessionId", e."botId", e."createdAt", e.payload -> 'yourTurn' AS request
      FROM session_entries e JOIN runs u ON u.id = e."runId" AND u."botId" = e."botId"
      JOIN threads t ON t.id = u."threadId" AND t."sessionId" = e."sessionId"
      WHERE e.type = 'assistant.text' AND e.payload ? 'yourTurn'
        AND ((t."groupId" IS NULL AND u."userId" = ${scope.userId} AND t."userId" = ${scope.userId})
          OR EXISTS (SELECT 1 FROM chat_groups g WHERE g.id = t."groupId" AND g."archivedAt" IS NULL
            AND ${groupPersonSql(scope.userId, Prisma.sql`g.id`)}))
        ${"spaceIds" in scope ? Prisma.sql`AND u."spaceId" = ANY(${[...scope.spaceIds]}::text[])` : Prisma.sql`AND t.id = ${scope.threadId}`}
        ${"botId" in scope && scope.botId ? Prisma.sql`AND e."botId" = ${scope.botId}` : Prisma.empty}
        ${entryId !== undefined ? Prisma.sql`AND e.id = ${entryId}` : Prisma.empty}
        AND ${ENTRY_ON_CHAIN}
    )
    SELECT q.* FROM questions q WHERE NOT EXISTS (
      SELECT 1 FROM session_entries e WHERE e.type = 'question.resolved'
        AND e."sessionId" = q."sessionId" AND e.payload ->> 'target' = q.id AND ${ENTRY_ON_CHAIN}
        AND (e.payload ->> 'dismissedBy' IS NULL
          ${asBot ? Prisma.empty : Prisma.sql`OR e.payload ->> 'dismissedBy' = ${scope.userId}`})
    ) ORDER BY q."createdAt", q.id`;
  return rows.flatMap((row) => {
    const request = ReplyQuestionSchema.safeParse(row.request);
    return request.success ? [{ ...row, request: request.data }] : [];
  });
}

export async function listReplyRequests(
  prisma: PrismaClient,
  userId: string,
  spaceIds: readonly string[],
) {
  const result = new Map<string, ReplyRequest[]>();
  if (!spaceIds.length) return result;
  const rows = await openReplyQuestions(prisma, { userId, spaceIds });
  if (!rows.length) return result;
  const runs = await prisma.run.findMany({
    where: {
      id: { in: rows.map((row) => row.runId) },
      OR: [
        { thread: { group: { archivedAt: null, people: { some: { userId } } } } },
        {
          userId,
          thread: { groupId: null },
          bot: { OR: [{ userId, archivedAt: null }, sharedWithFilter(userId)] },
        },
      ],
    },
    select: runContext,
  });
  const byRun = new Map(runs.map((run) => [run.id, run]));
  for (const { id, createdAt, runId, request } of rows) {
    const run = byRun.get(runId);
    if (!run) continue;
    const list = result.get(run.spaceId) ?? [];
    list.push({ ...itemContext(run), entryId: id, createdAt: createdAt.toISOString(), request });
    result.set(run.spaceId, list);
  }
  return result;
}

export async function resolveReplyRequest(
  tx: Prisma.TransactionClient,
  entryId: string,
  scope: QuestionScope,
  reason: "answered" | "dismissed" | "resolved",
) {
  // A concurrent reply, dismissal or rewind must take the same thread lock before appending.
  await tx.$queryRaw`SELECT id FROM threads WHERE id = ${scope.threadId} FOR UPDATE`;
  const [question] = await openReplyQuestions(tx, scope, entryId);
  if (!question) return false;
  await appendSessionEntryInTransaction(tx, {
    type: "question.resolved",
    sessionId: SessionId.parse(question.sessionId),
    botId: question.botId,
    payload: {
      target: EntryId.parse(question.id),
      reason,
      ...(reason === "dismissed" ? { dismissedBy: scope.userId } : {}),
    },
  });
  return true;
}

export async function listPendingForSpaces(
  prisma: PrismaClient,
  userId: string,
  spaceIds: readonly string[],
): Promise<Map<string, PendingItem[]>> {
  const bySpace = new Map<string, PendingItem[]>();
  if (spaceIds.length === 0) return bySpace;
  const runs = await prisma.run.findMany({
    where: {
      userId,
      spaceId: { in: [...spaceIds] },
      status: "waiting_input",
      thread: {
        OR: [
          { bot: { userId, archivedAt: null } },
          { userId, memberBot: sharedWithFilter(userId) },
          { group: { archivedAt: null, people: { some: { userId } } } },
        ],
      },
    },
    select: runContext,
  });
  if (runs.length === 0) return bySpace;
  const runById = new Map(runs.map((run) => [run.id, run]));
  const cards = await unansweredLatestCards(prisma, [...runById.keys()]);
  for (const entry of cards.flatMap(readableEntries)) {
    const run = entry.runId ? runById.get(entry.runId) : undefined;
    const block = askBlockOf(entry);
    if (!run || !block) continue;
    const list = bySpace.get(run.spaceId) ?? [];
    list.push({
      ...itemContext(run),
      entryId: entry.id,
      card: block,
      createdAt: entry.ts,
    });
    bySpace.set(run.spaceId, list);
  }
  // Oldest first: the bot that has waited longest leads, and a new card joins the end.
  for (const list of bySpace.values()) list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return bySpace;
}

/**
 * The approval cards the bot's paused runs in this thread wait on, oldest first, for the person the
 * run is for. A check-in's cards are its owner's alone, so they are left out unless asked for.
 */
export async function pendingApprovalCards(
  prisma: PrismaClient,
  run: { threadId: string; botId: string; userId: string },
  options: { checkIns: boolean },
): Promise<Extract<MessageBlock, { kind: "ask" }>[]> {
  const waiting = await prisma.run.findMany({
    where: {
      threadId: run.threadId,
      botId: run.botId,
      userId: run.userId,
      status: "waiting_input",
      ...(options.checkIns
        ? {}
        : { OR: [{ routineId: null }, { routine: { is: { internal: null } } }] }),
    },
    select: { id: true },
  });
  if (waiting.length === 0) return [];
  const cards = await unansweredLatestCards(
    prisma,
    waiting.map(({ id }) => id),
  );
  return cards
    .flatMap(readableEntries)
    .sort((a, b) => a.ts.localeCompare(b.ts))
    .flatMap((entry) => askBlockOf(entry) ?? [])
    .filter((card) => card.approvalEffectId !== undefined);
}

function unansweredLatestCards(prisma: PrismaClient, runIds: string[]) {
  return prisma.$queryRaw<SessionEntryRow[]>`
    WITH card AS (
      SELECT DISTINCT ON (e."runId") e.* FROM session_entries e
      WHERE e."runId" = ANY(${runIds}::text[]) AND e.type IN ('assistant.ask', 'effect.requested')
      ORDER BY e."runId", e.seq DESC)
    SELECT card.* FROM card
    WHERE NOT EXISTS (
      SELECT 1 FROM session_entries a
      WHERE a."sessionId" = card."sessionId" AND a.type = 'card.answered'
        AND a.payload ->> 'target' = card.id)
    AND NOT EXISTS (
      SELECT 1 FROM session_entries r
      WHERE r."runId" = card."runId" AND r.type = 'effect.resolved' AND r.seq > card.seq
        AND r.payload ->> 'effectId' = COALESCE(
          card.payload ->> 'effectId', card.payload -> 'block' ->> 'approvalEffectId'))`;
}

function readableEntries(row: SessionEntryRow) {
  try {
    return [sessionEntryFromRow(row)];
  } catch {
    return [];
  }
}
