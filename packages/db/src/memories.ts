import type { Memory } from "./client.js";

type Keys = Pick<Memory, "userId" | "spaceId" | "botId">;

export function memoryLevel({ userId, spaceId, botId }: Keys) {
  if (botId !== null) return userId === null ? "team" : "bot";
  return spaceId === null ? "user" : "space";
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

export function memoryLine({ text, createdAt }: Pick<Memory, "text" | "createdAt">) {
  return `- ${createdAt.toISOString().slice(0, 10)} ${text}`;
}
