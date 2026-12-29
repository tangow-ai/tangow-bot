import type { BotSharing } from "@tangow/contracts";
import { ACTIVE_RUN_STATUSES } from "@tangow/core";
import { cancelRunsInTransaction } from "./cancel-runs.js";
import type { Prisma } from "./client.js";
import { expireComputerExecutionLeases } from "./computers.js";

/** Sharing and primary selection lock the bot before reading visibility or the owner's pointer. */
export async function lockBotVisibility(
  tx: Prisma.TransactionClient,
  ownerId: string,
  botId: string,
) {
  const [bot] = await tx.$queryRaw<{ visibility: string }[]>`
    SELECT visibility FROM bots WHERE id = ${botId} AND "userId" = ${ownerId} FOR NO KEY UPDATE`;
  return bot?.visibility;
}

/** Apply an authorized change under the bot lock. Keep lost members' threads hidden. */
export async function writeBotSharing(
  tx: Prisma.TransactionClient,
  ownerId: string,
  botId: string,
  {
    visibility,
    userIds,
    connectors,
  }: Omit<BotSharing, "connectors"> & Partial<Pick<BotSharing, "connectors">>,
) {
  await tx.bot.update({
    where: { id: botId },
    data: { visibility, connectors },
  });
  await tx.botShare.deleteMany({ where: { botId, userId: { notIn: userIds } } });
  await tx.botShare.createMany({
    data: userIds.map((userId) => ({ botId, userId })),
    skipDuplicates: true,
  });
  if (visibility !== "space") {
    const runs = await tx.run.findMany({
      // Their runs of the bot anywhere: their own thread with it, and every group it is in.
      where: {
        botId,
        userId: { notIn: [...userIds, ownerId] },
        status: { in: [...ACTIVE_RUN_STATUSES] },
      },
      select: { id: true, taskId: true },
    });
    await cancelRunsInTransaction(tx, runs, new Date(), ownerId);
    // A cancelled run waiting on the screen gives the computer back at once.
    await expireComputerExecutionLeases(tx, { runId: { in: runs.map((run) => run.id) } });
    await tx.routine.updateMany({
      where: { botId, userId: { notIn: [...userIds, ownerId] } },
      data: { active: false, nextRunAt: null },
    });
  }
}
