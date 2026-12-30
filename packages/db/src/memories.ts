import type { AdapterContext } from "@tangow/adapter-kit";
import { sharedWithFilter } from "./bot-sharing.js";
import type { Memory } from "./client.js";
import { Prisma } from "./client.js";

/** The person's own direct threads while they can still use the bot and have nights on. */
export function nightThreads(
  userId: string,
  botId?: string,
  spaceId?: string,
): Prisma.ThreadWhereInput {
  const bot = {
    id: botId,
    spaceId,
    archivedAt: null,
    space: {
      deletingAt: null,
      memberships: { some: { userId, member: { user: { dreamOn: true } } } },
    },
  };
  return {
    userId,
    spaceId,
    OR: [{ bot: { ...bot, userId } }, { memberBot: { ...bot, ...sharedWithFilter(userId) } }],
  };
}

export const activeMemory = { replacedById: null, endedAt: null, hiddenAt: null } as const;
export const activeMemorySql = Prisma.join(
  Object.keys(activeMemory).map((field) => Prisma.sql`${Prisma.raw(`"${field}"`)} IS NULL`),
  " AND ",
);

type Keys = Pick<Memory, "userId" | "spaceId" | "botId"> & { groupId?: string | null };

// Channel deletions use endedAt. hiddenAt protects channel rows from older readers.
export function activeFact(groupId?: string | null) {
  return groupId ? { ...activeMemory, hiddenAt: undefined } : activeMemory;
}

export function memoryLevel({ userId, spaceId, botId, groupId }: Keys) {
  if (groupId) return "group";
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
  target:
    | { scope: "group"; groupId: string }
    | { scope: "user" | "space" }
    | { scope: "bot" | "team"; botId: string },
) {
  const groupId = target.scope === "group" ? target.groupId : null;
  return {
    groupId,
    userId: target.scope === "team" || groupId ? null : userId,
    spaceId: target.scope === "user" ? null : spaceId,
    botId: target.scope === "team" || target.scope === "bot" ? target.botId : null,
    ...activeFact(groupId),
  };
}

export function memoryLine(
  { text, createdAt, seenIn }: Pick<Memory, "text" | "createdAt"> & { seenIn?: string[] },
  id?: string,
) {
  return `- ${id ? `[${id}] ` : ""}${createdAt.toISOString().slice(0, 10)} ${seenIn?.length ? "(from app) " : ""}${text}`;
}

export function readableMemoryGroups(userId: string) {
  return Prisma.sql`
    SELECT g.id, g."spaceId", g.name FROM chat_groups g JOIN chat_group_people p ON p."groupId" = g.id
    JOIN spaces s ON s.id = g."spaceId" AND s."deletingAt" IS NULL
    JOIN space_members sm ON sm."spaceId" = s.id AND sm."userId" = p."userId"
    WHERE g."archivedAt" IS NULL AND p."userId" = ${userId}`;
}

export function readableMemoryGroup(
  { userId, spaceId }: Pick<AdapterContext, "userId" | "spaceId">,
  groupId: string,
) {
  return Prisma.sql`${readableMemoryGroups(userId)} AND g.id = ${groupId} AND g."spaceId" = ${spaceId}`;
}

export async function lockGroupMemory(
  tx: Prisma.TransactionClient,
  { userId, spaceId, botId, runId }: Pick<AdapterContext, "userId" | "spaceId" | "botId" | "runId">,
  groupId: string,
  privateSave = false,
) {
  // Sends and log appends take the thread before people and runs. A source FK needs it too.
  await tx.$queryRaw`SELECT id FROM chat_groups WHERE id = ${groupId} FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM threads WHERE "groupId" = ${groupId} FOR SHARE`;
  const people = await tx.$queryRaw<unknown[]>`
    ${readableMemoryGroup({ userId, spaceId }, groupId)} FOR SHARE OF g, p`;
  if (!people.length) return false;
  if (!runId) return !botId;
  if (!botId) return false;
  const running = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM runs r JOIN threads t ON t.id = r."threadId"
    JOIN chat_group_members m ON m."groupId" = t."groupId" AND m."botId" = r."botId"
    WHERE r.id = ${runId} AND r."userId" = ${userId} AND r."botId" = ${botId}
      AND t."groupId" = ${groupId} AND r.status = 'running' AND r.trigger NOT IN ('webhook','messaging')
    FOR SHARE OF r, m`;
  return (
    running.length > 0 &&
    (!privateSave || (await tx.chatGroupPerson.count({ where: { groupId } })) === 1)
  );
}
