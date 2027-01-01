import { PRIMARY_BOT_SHARING_CONFLICT } from "@tangow/contracts";
import type { ChannelPlace, PersonSpace } from "@tangow/core";
import { FIXED_WAKE_KINDS, FIXED_WAKES, isValidTimezone, nextCronDate } from "@tangow/core";
import { lockBotVisibility, writeBotSharing } from "./bot-visibility.js";
import type { Prisma, PrismaClient } from "./client.js";
import { followUpSourceRole } from "./messages.js";
import { routineReadsWakes } from "./sessions.js";
import { withTransactionRetry } from "./transaction-retry.js";

export { PRIMARY_BOT_SPAWN_KEY } from "@tangow/contracts";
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

/** The live spaces the person belongs to, their personal space marked. */
export async function personSpaces(db: Db, userId: string): Promise<PersonSpace[]> {
  const [homeId, memberships] = await Promise.all([
    personalSpaceId(db, userId),
    db.spaceMember.findMany({
      where: { userId, space: { deletingAt: null } },
      select: {
        space: { select: { id: true, name: true, organization: { select: { name: true } } } },
      },
    }),
  ]);
  return memberships.map(({ space }) => ({
    id: space.id,
    name: space.name,
    organizationName: space.organization.name,
    personal: space.id === homeId,
  }));
}

/** The person's live spaces with their own sections and live channels in each. */
export async function channelPlaces(db: Db, userId: string): Promise<ChannelPlace[]> {
  const spaces = await personSpaces(db, userId);
  const spaceId = { in: spaces.map((space) => space.id) };
  const [sections, channels] = await Promise.all([
    db.botSection.findMany({
      where: { userId, spaceId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, spaceId: true },
    }),
    db.chatGroup.findMany({
      where: { spaceId, archivedAt: null, people: { some: { userId } } },
      orderBy: { updatedAt: "desc" },
      // The latest ones, so a person with many channels cannot flood the prompt.
      take: 40,
      select: { name: true, spaceId: true },
    }),
  ]);
  return spaces.map((space) => ({
    space,
    sections: sections
      .filter((section) => section.spaceId === space.id)
      .map(({ id, name }) => ({ id, name })),
    channels: channels.filter((group) => group.spaceId === space.id).map((group) => group.name),
  }));
}

/**
 * The bots that may be a person's primary: their own top-level, live bots in their personal space,
 * in no group (archived included) that has another person.
 */
export function eligiblePrimaryBots(userId: string, spaceId: string) {
  return {
    userId,
    spaceId,
    parentBotId: null,
    archivedAt: null,
    groupMembers: { none: { group: { people: { some: { userId: { not: userId } } } } } },
  } satisfies Prisma.BotWhereInput;
}

/** Points the person at `botId` only while they have no primary bot yet. */
export async function claimPrimaryBot(
  db: PrismaClient,
  userId: string,
  botId: string,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    if ((await lockBotVisibility(tx, userId, botId)) !== "private") return false;
    const claimed = await tx.user.updateMany({
      where: { id: userId, primaryBotId: null },
      data: { primaryBotId: botId },
    });
    if (claimed.count === 1) await syncWakeRoutines(tx, userId);
    return true;
  });
}

/** Makes a newly created bot its owner's primary when they have none and it is eligible. */
export async function claimPrimaryBotIfUnset(
  db: PrismaClient,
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

/**
 * Whether a run answers its person alone, and so may read what the primary bot's wakes found:
 * their own message, reaction or skill, a follow-up of a message they typed in the app, a wake,
 * a routine they wrote or a connected agent with chat permission. A channel or webhook may
 * answer someone else, and so may anything it starts.
 */
export async function readsWakes(
  db: Db,
  run: { id: string; trigger: string; sourceMessageId: string | null; routineId: string | null },
): Promise<boolean> {
  if (
    run.trigger === "user" ||
    run.trigger === "external_agent" ||
    run.trigger === "reaction" ||
    run.trigger === "skill"
  )
    return true;
  if (run.trigger === "follow_up") return (await followUpSourceRole(db, run)) === "user";
  if (run.trigger === "routine" && run.routineId) {
    const routine = await db.routine.findUnique({
      where: { id: run.routineId },
      select: { internal: true, untrustedPrompt: true },
    });
    return routine !== null && routineReadsWakes(routine);
  }
  return false;
}

/**
 * A thread's history without what the bot's wakes wrote there (their messages, draft cards and
 * results), nor a compacted summary that may retell them.
 */
export async function withoutWakes<T extends { type: string; runId?: string | null }>(
  db: Db,
  botId: string,
  entries: T[],
): Promise<T[]> {
  if (!(await db.routine.findFirst({ where: { botId, internal: { not: null } } }))) return entries;
  const runIds = [...new Set(entries.flatMap((entry) => (entry.runId ? [entry.runId] : [])))];
  const wakes = await db.run.findMany({
    where: { id: { in: runIds }, routine: { internal: { not: null } } },
    select: { id: true },
  });
  const woken = new Set(wakes.map((wake) => wake.id));
  return entries.filter(
    (entry) => entry.type !== "compaction" && !(entry.runId && woken.has(entry.runId)),
  );
}

/** Refuses to archive or delete a bot while it is its owner's primary bot. */
export async function assertNotPrimaryBot(db: Db, botId: string): Promise<void> {
  if (await isPrimaryBot(db, botId)) {
    throw new PrimaryBotError("Choose another primary bot before archiving or deleting this one.");
  }
}

/**
 * The primary bot talks only to its owner and other Tangow bots: no agent connection, webhook or
 * team chat reaches it, and a group chat holds it only with its owner as the one human. Refuses
 * connecting one to it.
 */
export async function assertReachableByOthers(db: Db, botId: string): Promise<void> {
  if (await isPrimaryBot(db, botId)) {
    throw new PrimaryBotError("Your primary bot only talks to you.");
  }
}

/** Refuses a group that would hold anyone's primary bot with a human other than its owner. */
export async function assertPrimaryBotsOnlyWithOwner(
  db: Db,
  botIds: readonly string[],
  humanIds: readonly string[],
): Promise<void> {
  if (botIds.length === 0) return;
  const owners = await db.user.findMany({
    where: { primaryBotId: { in: [...botIds] } },
    select: { id: true },
  });
  if (owners.some((owner) => humanIds.some((humanId) => humanId !== owner.id))) {
    throw new PrimaryBotError("A primary bot only talks to its owner.");
  }
}

/** Returns the space where cancelled runs may still hold computer control, after commit. */
export async function setPrimaryBot(
  db: PrismaClient,
  userId: string,
  botId: string,
  stopSharing = false,
): Promise<string> {
  return withTransactionRetry(() =>
    db.$transaction(async (tx) => {
      const spaceId = await personalSpaceId(tx, userId);
      const visibility = await lockBotVisibility(tx, userId, botId);
      const bot =
        spaceId &&
        visibility &&
        (await tx.bot.findFirst({
          where: { id: botId, ...eligiblePrimaryBots(userId, spaceId) },
          select: { spaceId: true },
        }));
      if (!bot) {
        throw new PrimaryBotError(
          "Only a bot of yours in your personal space can be your primary bot.",
        );
      }
      if (visibility !== "private") {
        if (!stopSharing) throw new PrimaryBotError(PRIMARY_BOT_SHARING_CONFLICT);
        await writeBotSharing(tx, userId, botId, { visibility: "private", userIds: [] });
      }
      await tx.user.update({ where: { id: userId }, data: { primaryBotId: botId } });
      await syncWakeRoutines(tx, userId);
      return bot.spaceId;
    }),
  );
}

/**
 * The person's primary bot, and whether their fixed wakes are still to be made: a primary bot
 * chosen before wakes existed has none until this sees it. One indexed read, for `me` to call often.
 */
export async function primaryBotState(
  db: Db,
  userId: string,
): Promise<{ primaryBotId: string | null; wakesMissing: boolean } | null> {
  const [row] = await db.$queryRaw<{ primaryBotId: string | null; wakesMissing: boolean }[]>`
    SELECT "primaryBotId",
      "primaryBotId" IS NOT NULL AND timezone IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM routines WHERE id = ${fixedWakeId(userId, "morning")})
        AS "wakesMissing"
    FROM "user" WHERE id = ${userId}`;
  return row ?? null;
}

/** One id per person and fixed wake, so two syncs at once cannot make a second one. */
function fixedWakeId(userId: string, kind: string): string {
  return `wake-${kind}-${userId}`;
}

/**
 * Keeps the primary bot's wakes in step with the person: the three fixed wakes exist once there is
 * a primary bot and a time zone, every wake (checks included) sits on the primary bot and its
 * thread, and the fixed wakes run in the person's current time zone. Idempotent. The routine
 * reconciler enqueues a wake that comes due, so nothing here touches the job queue.
 */
export async function syncWakeRoutines(db: Db, userId: string): Promise<void> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      timezone: true,
      primaryBot: { select: { id: true, spaceId: true, thread: { select: { id: true } } } },
    },
  });
  const bot = user?.primaryBot;
  if (!user || !bot?.thread) return;
  const place = { botId: bot.id, spaceId: bot.spaceId, threadId: bot.thread.id };
  await db.routine.updateMany({
    where: { userId, internal: { not: null }, NOT: place },
    data: place,
  });
  const timezone = user.timezone;
  if (!timezone || !isValidTimezone(timezone)) return;
  const now = new Date();
  await db.routine.createMany({
    data: FIXED_WAKES.map((wake) => ({
      id: fixedWakeId(userId, wake.kind),
      ...place,
      userId,
      internal: wake.kind,
      name: wake.kind,
      prompt: "",
      crons: [wake.cron],
      timezone,
      active: true,
      nextRunAt: nextCronDate(wake.cron, now, timezone),
    })),
    skipDuplicates: true,
  });
  const moved = await db.routine.findMany({
    where: { userId, internal: { in: [...FIXED_WAKE_KINDS] }, NOT: { timezone } },
    select: { id: true, crons: true, timezone: true },
  });
  for (const routine of moved) {
    await db.routine.updateMany({
      where: { id: routine.id, timezone: routine.timezone },
      data: { timezone, nextRunAt: nextCronDate(routine.crons[0]!, now, timezone) },
    });
  }
}
