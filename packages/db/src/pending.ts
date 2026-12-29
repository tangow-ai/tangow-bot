import type { MessageBlock, PendingItem } from "@tangow/contracts";
import { sharedWithFilter } from "./bot-sharing.js";
import type { PrismaClient } from "./client.js";
import type { SessionEntryRow } from "./sessions.js";
import { askBlockOf, sessionEntryFromRow } from "./sessions.js";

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
    select: {
      id: true,
      spaceId: true,
      bot: { select: { id: true, name: true, avatarCharacter: true } },
      thread: { select: { group: { select: { id: true, name: true } } } },
    },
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
      botId: run.bot.id,
      botName: run.bot.name,
      avatarCharacter: run.bot.avatarCharacter,
      groupId: run.thread.group?.id ?? null,
      groupName: run.thread.group?.name ?? null,
      runId: run.id,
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
 * run is for. A check-in's cards are its owner's alone, so they are left out unless asked for, and
 * those from before `since`, when others joined the conversation, always are.
 */
export async function pendingApprovalCards(
  prisma: PrismaClient,
  run: { threadId: string; botId: string; userId: string },
  options: { checkIns: boolean; since?: Date },
): Promise<Extract<MessageBlock, { kind: "ask" }>[]> {
  const waiting = await prisma.run.findMany({
    where: {
      threadId: run.threadId,
      botId: run.botId,
      userId: run.userId,
      status: "waiting_input",
      ...(options.since ? { createdAt: { gte: options.since } } : {}),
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
