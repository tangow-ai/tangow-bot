import type { Memory, Prisma } from "./client.js";

type Keys = Pick<Memory, "userId" | "spaceId" | "botId">;

export function memoryLevel({ userId, spaceId, botId }: Keys) {
  if (botId !== null) return userId === null ? "team" : "bot";
  return spaceId === null ? "user" : "space";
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
      replacedById: null,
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
    replacedById: null,
  };
}

export function memoryLine({ text, createdAt }: Pick<Memory, "text" | "createdAt">, id?: string) {
  return `- ${id ? `[${id}] ` : ""}${createdAt.toISOString().slice(0, 10)} ${text}`;
}
