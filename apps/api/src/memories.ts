import type { MemoryStore, SaveMemoryRequest } from "@tangow/adapter-kit";
import { ABOUT_YOU, MemoryConflictError, MemoryEditError } from "@tangow/adapter-kit";
import type {
  AccountMemoryGroup,
  Actor,
  MemoryRecord,
  MemoryScope,
  SaveMemory,
} from "@tangow/contracts";
import type { Memory, MemoryDocument, NightAppName, PrismaClient } from "@tangow/db";
import {
  activeMemories,
  activeMemory,
  deleteActiveMemory,
  ENTRY_ON_CHAIN,
  IsolationError,
  isMemoryStarter,
  lockGroupMemory,
  memoryLevel,
  memoryLine,
  nightApps,
  Prisma,
  readableMemoryGroup,
  sharedWithFilter,
} from "@tangow/db";
import { removedMemories } from "@tangow/memory";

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

export function personalMemory({ userId, spaceId }: Actor, account = false) {
  return {
    userId,
    ...(account && { scope: "user", botId: null }),
    OR: [
      account ? { space: { memberships: { some: { userId } } } } : { spaceId },
      { spaceId: null, scope: ABOUT_YOU.scope, path: ABOUT_YOU.path, botId: null },
    ],
  };
}

export function documentDto(doc: MemoryDocument) {
  return {
    id: doc.id,
    scope: doc.scope as MemoryScope,
    botId: doc.botId,
    path: doc.path,
    content: doc.content,
    revision: doc.revision,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function accountRecords(actor: Actor) {
  const { spaceId: _, ...personal } = activeMemories(actor, { scope: "user" });
  return {
    ...personal,
    OR: [{ spaceId: null }, { space: { memberships: { some: { userId: actor.userId } } } }],
  };
}

export async function accountMemories(db: PrismaClient, actor: Actor, appName?: NightAppName) {
  const [memberships, rows, documents] = await Promise.all([
    db.spaceMember.findMany({
      where: { userId: actor.userId },
      select: { spaceId: true, space: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { spaceId: "asc" }],
    }),
    db.memory.findMany({
      where: accountRecords(actor),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    db.memoryDocument.findMany({
      where: personalMemory(actor, true),
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    }),
  ]);
  const groups = new Map<string | null, AccountMemoryGroup>();
  groups.set(null, { spaceId: null, spaceName: null, records: [], documents: [] });
  for (const { spaceId, space } of memberships) {
    groups.set(spaceId, { spaceId, spaceName: space.name, records: [], documents: [] });
  }
  const records = await memoryRecords(
    db,
    actor,
    rows,
    appName,
    memberships.map((member) => member.spaceId),
  );
  for (const [index, row] of rows.entries()) groups.get(row.spaceId)?.records.push(records[index]!);
  for (const doc of documents) {
    if (!doc.content.trim() || isMemoryStarter(doc.content, "space")) continue;
    groups.get(doc.spaceId)?.documents.push(documentDto(doc));
  }
  return [...groups.values()].filter(
    (group) => group.spaceId === null || group.records.length || group.documents.length,
  );
}

export async function listGroupMemories(
  db: PrismaClient,
  actor: Actor,
  groupId: string,
): Promise<MemoryRecord[]> {
  // The left join distinguishes an accessible empty channel from a missing membership.
  type Line = Pick<Memory, "id" | "text" | "createdAt">;
  const rows = await db.$queryRaw<(Line | { id: null })[]>`
    SELECT m.id, m.text, m."createdAt" FROM (${readableMemoryGroup(actor, groupId)}) g
    LEFT JOIN memories m ON m."groupId" = g.id AND m."spaceId" = ${actor.spaceId}
      AND m."replacedById" IS NULL AND m."endedAt" IS NULL
    ORDER BY m."createdAt" DESC, m.id DESC`;
  if (!rows.length) throw new IsolationError();
  return rows
    .filter((row) => row.id !== null)
    .map(({ id, text, createdAt }) => ({
      id,
      text,
      scope: "group",
      createdAt: createdAt.toISOString(),
      canDelete: true,
      source: null,
    }));
}

export async function listMemories(
  db: PrismaClient,
  actor: Actor,
  botId?: string,
  removed = false,
  appName?: NightAppName,
): Promise<MemoryRecord[]> {
  if (removed) {
    if (!botId) throw new IsolationError();
    const rows = await db.memory.findMany({
      where: { ...removedMemories(actor), botId },
      orderBy: [{ endedAt: "desc" }, { id: "desc" }],
    });
    return rows.map(({ id, text, createdAt, endedAt }) => ({
      id,
      text,
      scope: "bot",
      createdAt: createdAt.toISOString(),
      endedAt: endedAt!.toISOString(),
      canDelete: false,
      source: null,
    }));
  }
  const rows = await db.memory.findMany({
    where: { OR: botId ? botLevels(actor, botId) : personalLevels(actor) },
    include: { bot: { select: { userId: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return memoryRecords(db, actor, rows, appName);
}

async function memoryRecords(
  db: PrismaClient,
  actor: Actor,
  rows: (Memory & { bot?: { userId: string } | null })[],
  appName?: NightAppName,
  spaces?: string[],
): Promise<MemoryRecord[]> {
  const { userId } = actor;
  const spaceId = spaces ? { in: spaces } : actor.spaceId;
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
        select: {
          id: true,
          sessionId: true,
          spaceId: true,
          botId: true,
          memberBotId: true,
          bot: { select: { name: true } },
          memberBot: { select: { name: true } },
        },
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
  const apps = new Map(
    rows.some((row) => row.seenIn.length)
      ? (await nightApps(db, userId, appName)).map((app) => [app.id, app.name])
      : [],
  );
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
      ...(row.seenIn.length
        ? { apps: [...new Set(row.seenIn.flatMap((id) => apps.get(id) ?? []))] }
        : {}),
      text: row.text,
      createdAt: row.createdAt.toISOString(),
      canDelete: row.userId === userId || row.bot?.userId === userId,
      source:
        sourceBotId && thread
          ? {
              botId: sourceBotId,
              messageId,
              ...(spaces && {
                spaceId: thread.spaceId,
                botName: thread.bot?.name ?? thread.memberBot?.name,
              }),
            }
          : null,
    };
  });
}

export async function saveMemory(
  { prisma, memory }: { prisma: PrismaClient; memory: MemoryStore },
  actor: Actor,
  input: SaveMemory,
) {
  const { text } = input;
  let replaces: SaveMemoryRequest["replaces"];
  if ("groupId" in input) {
    if (input.id)
      replaces = { id: input.id, botId: "", personal: false, team: false, keepLevel: true };
  } else if ("id" in input) {
    const row = await prisma.memory.findFirst({
      where: {
        id: input.id,
        userId: actor.userId,
        OR: [{ botId: null }, { bot: { archivedAt: null } }],
      },
      select: { botId: true },
    });
    if (!row) throw new IsolationError();
    replaces = {
      id: input.id,
      botId: row.botId ?? "",
      personal: "user",
      allSpaces: true,
      team: false,
      keepLevel: true,
    };
  }
  try {
    const { id } = await memory.save(
      {
        ...("groupId" in input
          ? { scope: "group" as const, groupId: input.groupId }
          : "spaceId" in input && input.spaceId !== null
            ? { scope: "space" as const, spaceId: input.spaceId }
            : { scope: "user" as const }),
        text,
        replaces,
        sourceThreadId: null,
        sourceMessageId: null,
      },
      {
        userId: actor.userId,
        spaceId: actor.spaceId,
        operationId: "mem",
        traceId: "mem",
        signal: new AbortController().signal,
      },
    );
    return { id };
  } catch (error) {
    if (!(error instanceof MemoryEditError)) throw error;
    if (!error.current) throw new IsolationError();
    if (error.current.text === text) return { id: error.current.id };
    throw new MemoryConflictError();
  }
}

export async function deleteGroupMemory(
  db: PrismaClient,
  actor: Actor,
  { id, groupId }: { id: string; groupId: string },
) {
  return db.$transaction(async (tx) => {
    if (!(await lockGroupMemory(tx, actor, groupId))) throw new IsolationError();
    const [creator] = await tx.$queryRaw<{ dreamOn: boolean }[]>`
      SELECT u."dreamOn" FROM "user" u JOIN chat_groups g ON g."userId" = u.id
      WHERE g.id = ${groupId} FOR UPDATE OF u`;
    const where = { id, ...activeMemories(actor, { scope: "group", groupId }) };
    const { count } = creator?.dreamOn
      ? await tx.memory.updateMany({ where, data: { endedAt: new Date() } })
      : await tx.memory.deleteMany({ where });
    if (!count) throw new IsolationError();
    return { ok: true as const };
  });
}

export async function deleteMemory(db: PrismaClient, actor: Actor, id: string, account = false) {
  const { count } = await db.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<
      { dreamOn: boolean }[]
    >`SELECT "dreamOn" FROM "user" WHERE id = ${actor.userId} FOR UPDATE`;
    if (user?.dreamOn) {
      const hidden = await tx.memory.updateMany({
        where: account
          ? { id, ...accountRecords(actor) }
          : {
              id,
              ...activeMemory,
              userId: actor.userId,
              OR: [{ spaceId: null }, { spaceId: actor.spaceId }],
            },
        data: { hiddenAt: new Date() },
      });
      if (hidden.count) return hidden;
    }
    return account
      ? tx.memory.deleteMany({ where: { id, ...accountRecords(actor) } })
      : deleteActiveMemory(tx, actor, id);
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
            { userId, spaceId, botId: { not: null }, ...activeMemory },
            { userId: null, spaceId, bot: { userId, spaceId }, ...activeMemory },
          ],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const files = new Map<string, string[]>();
  for (const row of rows) {
    const level = memoryLevel(row);
    if (level === "group") continue;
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
