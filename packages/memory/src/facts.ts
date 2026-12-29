import { randomInt } from "node:crypto";
import type { AdapterContext, SaveMemoryRequest } from "@tangow/adapter-kit";
import { MemoryEditError } from "@tangow/adapter-kit";
import type { activeMemories, Prisma, PrismaClient } from "@tangow/db";
import { activeFact, activeMemory, IsolationError, memoryLevel } from "@tangow/db";

export function factKey(
  {
    userId,
    spaceId,
    botId,
    groupId = null,
  }: Pick<ReturnType<typeof activeMemories>, "userId" | "spaceId" | "botId"> & {
    groupId?: string | null;
  },
  text: string,
) {
  return { userId, spaceId, botId, ...activeFact(groupId), text, groupId };
}

export async function lockFacts(tx: Prisma.TransactionClient, keys: ReturnType<typeof factKey>[]) {
  // Keep the lock names of existing levels stable across a rolling upgrade.
  // Corrections and merges can target the same texts in different orders.
  for (const value of new Set(
    keys.map(({ groupId, ...key }) => JSON.stringify(groupId ? { ...key, groupId } : key)).sort(),
  )) {
    const lock = `memory:${value}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
  }
}

export async function saveFact(
  tx: Prisma.TransactionClient,
  key: ReturnType<typeof activeMemories> & { text: string },
  {
    sourceThreadId,
    sourceMessageId,
    seenIn = [],
  }: Pick<SaveMemoryRequest, "sourceThreadId" | "sourceMessageId"> & { seenIn?: string[] },
  createdAt?: Date,
) {
  const existing = await tx.memory.findFirst({ where: key });
  // An API deletion can race the lookup. Keep a reused destination alive through commit.
  if (
    existing &&
    (
      await tx.$queryRaw<unknown[]>`SELECT id FROM memories WHERE id = ${existing.id}
        AND "replacedById" IS NULL AND "endedAt" IS NULL
        AND ("groupId" IS NOT NULL OR "hiddenAt" IS NULL) FOR UPDATE`
    ).length
  ) {
    // Only a new message confirms a fact again. Compaction may rediscover an old fact.
    if (!createdAt && sourceMessageId && existing.sourceMessageId !== sourceMessageId) {
      await tx.memory.update({
        where: { id: existing.id },
        data: { createdAt: new Date(), sourceMessageId, sourceThreadId },
      });
    }
    return { id: existing.id, created: false };
  }
  return insertFact(tx, { ...key, createdAt, sourceThreadId, sourceMessageId, seenIn });
}

export async function insertFact(
  tx: Prisma.TransactionClient,
  data: Omit<Prisma.MemoryCreateManyInput, "id">,
) {
  // A pre-channel server would accept a known channel id as a space correction.
  // Its edit and history lookups both stop at hidden rows, including after a rollback.
  const hiddenAt = data.groupId ? new Date() : data.hiddenAt;
  // The primary key is the only unique constraint. Retry a short id collision.
  for (;;) {
    const id = randomInt(36 ** 8)
      .toString(36)
      .padStart(8, "0");
    const [saved] = await tx.memory.createManyAndReturn({
      data: [{ ...data, id, hiddenAt }],
      skipDuplicates: true,
    });
    if (saved) return { id: saved.id, created: true };
  }
}

type Owner = Pick<AdapterContext, "userId" | "spaceId">;

export function removedMemories({ userId, spaceId }: Owner) {
  return { userId, spaceId, bot: { userId, spaceId }, ...activeMemory, endedAt: { not: null } };
}

export async function restoreMemory(db: PrismaClient, actor: Owner, id: string) {
  return db.$transaction(async (tx) => {
    const where = { id, ...removedMemories(actor) };
    const row = await tx.memory.findFirst({ where });
    if (!row) throw new IsolationError();
    const key = factKey(row, row.text);
    await lockFacts(tx, [key]);
    const existing = await tx.memory.findFirst({ where: key });
    const { count } = existing
      ? await tx.memory.deleteMany({ where })
      : await tx.memory.updateMany({ where, data: { endedAt: null } });
    if (!count) throw new IsolationError();
    return { ok: true as const };
  });
}

export async function requireMemorySpace(
  tx: Prisma.TransactionClient,
  userId: string,
  spaceId: string,
) {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM spaces s JOIN space_members m ON m."spaceId" = s.id
    WHERE s.id = ${spaceId} AND m."userId" = ${userId} AND s."deletingAt" IS NULL
    FOR SHARE`;
  if (!rows.length) throw new MemoryEditError();
}

// Follow stale ids for an actionable error, checking the stored audience at every hop.
export async function editableMemory(
  tx: Prisma.TransactionClient,
  context: Pick<AdapterContext, "userId" | "spaceId">,
  edit: NonNullable<SaveMemoryRequest["replaces"]>,
  deleted?: Error,
  groupId?: string,
) {
  let id = edit.id;
  for (;;) {
    const row = await tx.memory.findUnique({ where: { id } });
    if (!row || row.endedAt) throw new MemoryEditError();
    const level = memoryLevel(row);
    const acrossSpaces = level === "space" && edit.personal === "user" && edit.allSpaces;
    if (
      (row.groupId ?? null) !== (groupId ?? null) ||
      (row.botId !== null && row.botId !== edit.botId) ||
      (row.spaceId !== null && row.spaceId !== context.spaceId && !acrossSpaces) ||
      (row.userId !== null && row.userId !== context.userId) ||
      (level === "team" && !edit.team) ||
      (level === "user" && edit.personal !== "user") ||
      (level === "space" && !edit.personal)
    )
      throw new MemoryEditError();
    if (acrossSpaces && row.spaceId !== null)
      await requireMemorySpace(tx, context.userId, row.spaceId);
    if (!groupId && row.hiddenAt) throw deleted ?? new MemoryEditError();
    if (row.replacedById) {
      id = row.replacedById;
      continue;
    }
    if (id !== edit.id) throw new MemoryEditError({ id, text: row.text });
    return row;
  }
}
