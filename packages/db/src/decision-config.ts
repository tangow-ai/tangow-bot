import type { PrismaClient } from "./client.js";

export function findSpaceDecisionConfig(
  prisma: Pick<PrismaClient, "spaceDecisionConfig">,
  spaceId: string,
) {
  return prisma.spaceDecisionConfig.findUnique({ where: { spaceId } });
}
