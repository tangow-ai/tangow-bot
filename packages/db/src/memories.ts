import type { Memory } from "./client.js";
import { Prisma } from "./client.js";

export const activeMemory = { replacedById: null, endedAt: null, hiddenAt: null } as const;
export const activeMemorySql = Prisma.join(
  Object.keys(activeMemory).map((field) => Prisma.sql`${Prisma.raw(`"${field}"`)} IS NULL`),
  " AND ",
);

type Keys = Pick<Memory, "userId" | "spaceId" | "botId">;

export function memoryLevel({ userId, spaceId, botId }: Keys) {
  if (botId !== null) return userId === null ? "team" : "bot";
  return spaceId === null ? "user" : "space";
}

/** Only these exact prefixes were seeded. The old user template lived in the space document. */
export function isMemoryStarter(
  content: string,
  level: ReturnType<typeof memoryLevel>,
  ownedBotName?: string,
) {
  const text = content.trimEnd().replaceAll("\r\n", "\n");
  if (level === "bot" && ownedBotName) return text === `# ${ownedBotName}`;
  return (
    level === "space" &&
    (text === "# Space memory" ||
      text === "# Space memory\n\nPreferences and context kept within this space live here." ||
      text === "# User memory\n\nAccount-wide preferences live here.")
  );
}

export function deleteActiveMemory(
  db: Prisma.TransactionClient,
  actor: { userId: string; spaceId: string },
  id: string,
) {
  const { spaceId, userId } = actor;
  return db.memory.deleteMany({
    where: {
      id,
      ...activeMemory,
      OR: [
        { userId, spaceId: null },
        { userId, spaceId },
        { userId: null, spaceId, bot: { userId, spaceId } },
      ],
    },
  });
}

export function activeMemories(
  { userId, spaceId }: { userId: string; spaceId: string },
  target: { scope: "user" | "space" } | { scope: "bot" | "team"; botId: string },
) {
  return {
    userId: target.scope === "team" ? null : userId,
    spaceId: target.scope === "user" ? null : spaceId,
    botId: "botId" in target ? target.botId : null,
    ...activeMemory,
  };
}

export function memoryLine(
  { text, createdAt, seenIn }: Pick<Memory, "text" | "createdAt"> & { seenIn?: string[] },
  id?: string,
) {
  return `- ${id ? `[${id}] ` : ""}${createdAt.toISOString().slice(0, 10)} ${seenIn?.length ? "(from app) " : ""}${text}`;
}
