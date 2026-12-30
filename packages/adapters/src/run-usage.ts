import type { AgentRuntimeEvent } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { getLogger } from "@tangow/logging";

/** A model call's spend, counted on the usage screen under the run's bot. */
export async function recordRunUsage(
  deps: { prisma: PrismaClient },
  target: { spaceId: string; userId: string; botId: string; runId?: string; category: string },
  event: Extract<AgentRuntimeEvent, { type: "usage" }>,
): Promise<void> {
  getLogger().info("agent.run.usage", {
    runId: target.runId,
    botId: target.botId,
    provider: event.provider,
    model: event.model,
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    // Left out entirely when the provider reports no cache counters.
    ...(event.cacheReadTokens === undefined ? {} : { cacheReadTokens: event.cacheReadTokens }),
    ...(event.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: event.cacheWriteTokens }),
  });
  await deps.prisma.usageRecord.create({
    data: {
      spaceId: target.spaceId,
      botId: target.botId,
      userId: target.userId,
      runId: target.runId,
      provider: event.provider,
      model: event.model,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      category: target.category,
    },
  });
}
