import { randomInt } from "node:crypto";
import type { SaveMemoryRequest } from "@tangow/adapter-kit";
import type { activeMemories, Prisma } from "@tangow/db";
import { activeMemory, activeMemorySql } from "@tangow/db";

export function factKey(
  {
    userId,
    spaceId,
    botId,
  }: Pick<ReturnType<typeof activeMemories>, "userId" | "spaceId" | "botId">,
  text: string,
) {
  return { userId, spaceId, botId, ...activeMemory, text };
}

export async function lockFacts(tx: Prisma.TransactionClient, keys: ReturnType<typeof factKey>[]) {
  // Corrections and conversions can target the same texts in different orders.
  for (const value of new Set(keys.map((key) => JSON.stringify(key)).sort())) {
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
  }: Pick<SaveMemoryRequest, "sourceThreadId" | "sourceMessageId">,
  createdAt?: Date,
) {
  const existing = await tx.memory.findFirst({ where: key });
  // An API deletion can race the lookup. Keep a reused destination alive through commit.
  if (
    existing &&
    (
      await tx.$queryRaw<
        unknown[]
      >`SELECT id FROM memories WHERE id = ${existing.id} AND ${activeMemorySql} FOR UPDATE`
    ).length
  ) {
    // Only a new message confirms a fact again. Compaction may rediscover an old fact.
    if (sourceMessageId && existing.sourceMessageId !== sourceMessageId) {
      await tx.memory.update({
        where: { id: existing.id },
        data: { createdAt: new Date(), sourceMessageId, sourceThreadId },
      });
    }
    return { id: existing.id, created: false };
  }
  // The primary key is the only unique constraint. Retry a short id collision.
  for (;;) {
    const id = randomInt(36 ** 8)
      .toString(36)
      .padStart(8, "0");
    const [saved] = await tx.memory.createManyAndReturn({
      data: [{ ...key, id, createdAt, sourceThreadId, sourceMessageId }],
      skipDuplicates: true,
    });
    if (saved) return { id: saved.id, created: true };
  }
}
