import type { ChannelProposal } from "@tangow/core";
import { buildChannelBriefPrompt, CHANNEL_OPENED_BY_YOU_PROMPT } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import {
  createBotMessageInTransaction,
  createGroupInTransaction,
  threadEventSeq,
} from "@tangow/db";

export type ChannelCreated = {
  result: { ok: true; groupId: string; name: string };
  threadId: string;
  /** The first run of the bot that answers first in the channel. */
  leadRunId: string;
  eventSeq: number;
};

/**
 * Creates the channel a card proposed, from its stored request only: the group with its bots, the
 * first answering by default, filed in its section; the brief as the primary bot's message; and
 * the run of the bot that answers first, so someone starts on the project. The card's effect moves from `effect.status` to
 * completed in the same transaction, so a second call for this card creates nothing and throws.
 */
export async function createChannelFromProposal(
  prisma: PrismaClient,
  effect: { id: string; status: "executing" | "denied" },
  proposal: ChannelProposal,
  owner: { userId: string; primaryBot: { id: string; name: string } },
): Promise<ChannelCreated> {
  const actor = { userId: owner.userId, spaceId: proposal.space.id };
  const botIds = proposal.bots.map((bot) => bot.id);
  const leadBotId = botIds[0]!;
  return prisma.$transaction(async (tx) => {
    const group = await createGroupInTransaction(tx, actor, {
      name: proposal.name,
      botIds,
      leadBotId,
      sectionId: proposal.section?.id ?? null,
    });
    const threadId = group.thread!.id;
    await createBotMessageInTransaction(tx, {
      threadId,
      botId: owner.primaryBot.id,
      blocks: [{ kind: "text", text: proposal.brief }],
    });
    const lead = { spaceId: actor.spaceId, botId: leadBotId, threadId, userId: owner.userId };
    const task = await tx.task.create({
      data: {
        ...lead,
        prompt:
          leadBotId === owner.primaryBot.id
            ? CHANNEL_OPENED_BY_YOU_PROMPT
            : buildChannelBriefPrompt(owner.primaryBot, proposal.brief),
        status: "queued",
      },
    });
    const { id: leadRunId } = await tx.run.create({
      data: {
        ...lead,
        taskId: task.id,
        status: "queued",
        trigger: "bot_message",
        clientNonce: `channel:${effect.id}`,
      },
      select: { id: true },
    });
    const result = { ok: true as const, groupId: group.id, name: proposal.name };
    const moved = await tx.externalEffect.updateMany({
      where: { id: effect.id, status: effect.status },
      data: { status: "completed", result },
    });
    if (moved.count !== 1) throw new Error("This channel card was already settled.");
    return { result, threadId, leadRunId, eventSeq: await threadEventSeq(tx, threadId) };
  });
}
