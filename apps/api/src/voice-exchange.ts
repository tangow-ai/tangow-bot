import { isSecretAskBlock } from "@tangow/core";
import type { Prisma } from "@tangow/db";
import {
  createBotMessageInTransaction,
  createThreadMessageInTransaction,
  latestRunAsk,
  threadEventSeq,
} from "@tangow/db";
import type { RouterDeps } from "./router.js";

export async function secretWaits(db: Prisma.TransactionClient, threadId: string) {
  const waiting = await db.run.findMany({
    where: { threadId, status: "waiting_input" },
    select: { id: true },
  });
  for (const { id } of waiting) {
    const card = await latestRunAsk(db, id);
    if (card && isSecretAskBlock(card.block)) return true;
  }
  return false;
}

export async function writeVoiceExchange(
  { prisma, events }: Pick<RouterDeps, "prisma" | "events">,
  {
    botId,
    threadId,
    heard,
    reply,
  }: { botId: string; threadId: string; heard: string; reply?: string },
) {
  const seq = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    if (await secretWaits(tx, threadId)) return undefined;
    await createThreadMessageInTransaction(tx, {
      threadId,
      role: "user",
      blocks: [{ kind: "text", text: heard }],
      voice: true,
    });
    if (reply)
      await createBotMessageInTransaction(tx, {
        threadId,
        botId,
        blocks: [{ kind: "text", text: reply }],
        voice: true,
        markUnread: false,
      });
    return threadEventSeq(tx, threadId);
  });
  if (seq !== undefined) await events.notify(threadId, seq);
}
