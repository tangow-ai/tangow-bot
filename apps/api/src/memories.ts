import type { Actor, MemoryRecord } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import {
  activeMemories,
  ENTRY_ON_CHAIN,
  IsolationError,
  memoryLevel,
  memoryLine,
  Prisma,
  sharedWithFilter,
} from "@tangow/db";

function personalLevels(actor: Actor) {
  return [activeMemories(actor, { scope: "user" }), activeMemories(actor, { scope: "space" })];
}

function botLevels(actor: Actor, botId: string) {
  return [
    activeMemories(actor, { scope: "bot", botId }),
    {
      ...activeMemories(actor, { scope: "team", botId }),
      bot: { OR: [{ userId: actor.userId }, sharedWithFilter(actor.userId, actor.spaceId)] },
    },
  ];
}

export async function listMemories(
  db: PrismaClient,
  actor: Actor,
  botId?: string,
): Promise<MemoryRecord[]> {
  const rows = await db.memory.findMany({
    where: { OR: botId ? botLevels(actor, botId) : personalLevels(actor) },
    include: { bot: { select: { userId: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const { spaceId, userId } = actor;
  const ids = rows.flatMap((row) => (row.sourceThreadId ? [row.sourceThreadId] : []));
  // A member's private thread with a bot is distinct from the owner's.
  const threads = ids.length
    ? await db.thread.findMany({
        where: {
          id: { in: ids },
          userId,
          spaceId,
          OR: [
            { bot: { spaceId, userId, archivedAt: null } },
            { memberBot: sharedWithFilter(userId, spaceId) },
          ],
        },
        select: { id: true, sessionId: true, botId: true, memberBotId: true },
      })
    : [];
  const sources = new Map(threads.map((thread) => [thread.id, thread]));
  const messages = rows.flatMap((row) =>
    row.sourceMessageId && row.sourceThreadId && sources.has(row.sourceThreadId)
      ? [row.sourceMessageId]
      : [],
  );
  // A clear or rewind leaves entries in the log, outside the visible conversation.
  const visible = messages.length
    ? await db.$queryRaw<{ id: string; sessionId: string }[]>`
        SELECT e.id, e."sessionId" FROM session_entries e
        WHERE e.id IN (${Prisma.join(messages)}) AND ${ENTRY_ON_CHAIN}`
    : [];
  const sessions = new Map(visible.map((entry) => [entry.id, entry.sessionId]));
  return rows.map((row) => {
    const thread = row.sourceThreadId ? sources.get(row.sourceThreadId) : undefined;
    const sourceBotId = thread?.botId ?? thread?.memberBotId;
    const messageId =
      row.sourceMessageId && thread && sessions.get(row.sourceMessageId) === thread.sessionId
        ? row.sourceMessageId
        : null;
    return {
      id: row.id,
      scope: memoryLevel(row),
      text: row.text,
      createdAt: row.createdAt.toISOString(),
      canDelete: row.userId === userId || row.bot?.userId === userId,
      source: sourceBotId ? { botId: sourceBotId, messageId } : null,
    };
  });
}

export async function deleteMemory(db: PrismaClient, actor: Actor, id: string) {
  const { spaceId, userId } = actor;
  const { count } = await db.memory.deleteMany({
    where: {
      id,
      replacedById: null,
      OR: [
        { userId, spaceId: null },
        { userId, spaceId },
        { userId: null, spaceId, bot: { userId, spaceId } },
      ],
    },
  });
  if (!count) throw new IsolationError();
  return { ok: true as const };
}

export async function exportMemories(db: PrismaClient, actor: Actor, botId?: string) {
  const { spaceId, userId } = actor;
  const rows = await db.memory.findMany({
    where: {
      OR: botId
        ? botLevels(actor, botId)
        : [
            ...personalLevels(actor),
            { userId, spaceId, botId: { not: null }, replacedById: null },
            { userId: null, spaceId, bot: { userId, spaceId }, replacedById: null },
          ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const files = new Map<string, string[]>();
  for (const row of rows) {
    const level = memoryLevel(row);
    const prefix = !botId && row.botId ? `bots/${row.botId}/` : "";
    const path =
      prefix +
      {
        user: "About you.md",
        space: "Space memories.md",
        bot: "Memories.md",
        team: "team/Memories.md",
      }[level];
    const lines = files.get(path) ?? [];
    lines.push(memoryLine(row));
    files.set(path, lines);
  }
  return Array.from(files, ([path, lines]) => ({ path, content: lines.join("\n") }));
}
