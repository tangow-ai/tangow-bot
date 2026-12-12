import type { PendingItem } from "@tangow/contracts";
import { plainText } from "@tangow/core";
import { sharedWithFilter } from "./bot-sharing.js";
import type { PrismaClient } from "./client.js";
import type { SessionEntryRow } from "./sessions.js";
import { sessionEntryFromRow } from "./sessions.js";

const PENDING_TEXT_MAX = 200;

/**
 * What waits on the person, by space: the card each run of theirs is parked on, in a bot or group
 * conversation they still have. Newest first.
 */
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
      botId: true,
      threadId: true,
      thread: { select: { groupId: true } },
    },
  });
  if (runs.length === 0) return bySpace;
  const runById = new Map(runs.map((run) => [run.id, run]));
  const cards = await pendingCards(prisma, [...runById.keys()]);
  for (const entry of cards.flatMap(decodedCard)) {
    const run = entry.runId ? runById.get(entry.runId) : undefined;
    const block =
      entry.type === "assistant.ask"
        ? entry.payload.block
        : entry.type === "effect.requested"
          ? entry.payload.card
          : undefined;
    if (!run || !block) continue;
    const list = bySpace.get(run.spaceId) ?? [];
    list.push({
      threadId: run.threadId,
      botId: run.botId,
      groupId: run.thread.groupId,
      runId: run.id,
      entryId: entry.id,
      kind: block.draft
        ? "draft"
        : block.approvalEffectId || block.proposal || block.spawnBot
          ? "approval"
          : "question",
      text: oneLine(block.text || block.questions?.[0]?.question || ""),
      createdAt: entry.ts,
    });
    bySpace.set(run.spaceId, list);
  }
  for (const list of bySpace.values()) list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return bySpace;
}

/**
 * Each run's newest card, as `latestRunAsk` reads it, unless it was answered: a question by its
 * `card.answered`, an approval or a draft by a later `effect.resolved` of its effect. A helper back
 * to waiting on its bot keeps an answered card as its newest; a reopened draft asks anew.
 */
function pendingCards(prisma: PrismaClient, runIds: string[]) {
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

/** A card this server cannot read is left out of the list, never failing the navigation. */
function decodedCard(row: SessionEntryRow) {
  try {
    return [sessionEntryFromRow(row)];
  } catch {
    return [];
  }
}

function oneLine(markdown: string): string {
  const text = plainText(markdown).replace(/\s+/g, " ").trim();
  return text.length > PENDING_TEXT_MAX ? `${text.slice(0, PENDING_TEXT_MAX - 1)}…` : text;
}
