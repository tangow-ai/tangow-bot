import type { Prisma, PrismaClient } from "./client.js";

/** Chief's spawn key: the primary bot Tangow creates, and the one an earlier onboarding left. */
export const PRIMARY_BOT_SPAWN_KEY = "onboarding:first";
export const PRIMARY_BOT_NAME = "Chief";

/** Refused because the bot is, or cannot become, the person's primary bot. */
export class PrimaryBotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrimaryBotError";
  }
}

type Db = PrismaClient | Prisma.TransactionClient;

/** The person's personal space: the default space they own. */
export async function personalSpaceId(db: Db, userId: string): Promise<string | null> {
  const home = await db.spaceMember.findFirst({
    where: { userId, role: "owner", space: { isDefault: true } },
    orderBy: { createdAt: "asc" },
    select: { spaceId: true },
  });
  return home?.spaceId ?? null;
}

/** The bots that may be a person's primary: their own top-level, live bots in their personal space. */
export function eligiblePrimaryBots(userId: string, spaceId: string) {
  return { userId, spaceId, parentBotId: null, archivedAt: null } satisfies Prisma.BotWhereInput;
}

/** Points the person at `botId` only while they have no primary bot yet. */
export async function claimPrimaryBot(db: Db, userId: string, botId: string): Promise<void> {
  await db.user.updateMany({
    where: { id: userId, primaryBotId: null },
    data: { primaryBotId: botId },
  });
}

/** Makes a newly created bot its owner's primary when they have none and it is eligible. */
export async function claimPrimaryBotIfUnset(
  db: Db,
  bot: { id: string; userId: string; spaceId: string; parentBotId: string | null },
): Promise<void> {
  if (bot.parentBotId) return;
  const owner = await db.user.findUnique({
    where: { id: bot.userId },
    select: { primaryBotId: true },
  });
  if (!owner || owner.primaryBotId) return;
  if ((await personalSpaceId(db, bot.userId)) !== bot.spaceId) return;
  await claimPrimaryBot(db, bot.userId, bot.id);
}

/** Whether the bot is its owner's primary bot. */
export async function isPrimaryBot(db: Db, botId: string): Promise<boolean> {
  const owner = await db.user.findUnique({ where: { primaryBotId: botId }, select: { id: true } });
  return owner !== null;
}

/** Refuses to archive or delete a bot while it is its owner's primary bot. */
export async function assertNotPrimaryBot(db: Db, botId: string): Promise<void> {
  if (await isPrimaryBot(db, botId)) {
    throw new PrimaryBotError("Choose another primary bot before archiving or deleting this one.");
  }
}

/** Makes one of the person's eligible bots their primary bot. */
export async function setPrimaryBot(db: Db, userId: string, botId: string): Promise<void> {
  const spaceId = await personalSpaceId(db, userId);
  const bot = spaceId
    ? await db.bot.findFirst({
        where: { id: botId, ...eligiblePrimaryBots(userId, spaceId) },
        select: { id: true },
      })
    : null;
  if (!bot) {
    throw new PrimaryBotError(
      "Only a bot of yours in your personal space can be your primary bot.",
    );
  }
  // The primary bot's internal routines, once they exist, move with the pointer here.
  await db.user.update({ where: { id: userId }, data: { primaryBotId: bot.id } });
}
