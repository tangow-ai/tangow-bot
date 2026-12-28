import { spaceLabel } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { personSpaces } from "@tangow/db";

/**
 * The run's person's accounts in the run's space. Their primary bot answering them adds their Composio accounts
 * in every other live space they belong to, each labeled with its space, but only those connected
 * to a real account: one without would fall back to the run space's account when called.
 */
export async function loadRunConnections(
  prisma: PrismaClient,
  run: { userId: string; spaceId: string },
  allSpaces: boolean,
) {
  const others = allSpaces
    ? (await personSpaces(prisma, run.userId)).filter((space) => space.id !== run.spaceId)
    : [];
  const rows = await prisma.connection.findMany({
    where: others.length
      ? {
          userId: run.userId,
          OR: [
            { spaceId: run.spaceId },
            {
              spaceId: { in: others.map((space) => space.id) },
              connectorId: "composio",
              status: "connected",
              providerRef: { not: null },
            },
          ],
        }
      : { userId: run.userId, spaceId: run.spaceId },
    select: {
      id: true,
      spaceId: true,
      connectorId: true,
      provider: true,
      providerRef: true,
      displayName: true,
      status: true,
    },
    orderBy: { id: "asc" },
  });
  const labels = new Map(others.map((space) => [space.id, spaceLabel(space)]));
  return rows.flatMap((row): Array<(typeof rows)[number] & { spaceLabel?: string }> => {
    const label = labels.get(row.spaceId);
    if (!label) return [row];
    const ref = row.providerRef?.trim().toLowerCase();
    return ref && ref !== row.provider.trim().toLowerCase() ? [{ ...row, spaceLabel: label }] : [];
  });
}

export function connectedAccount(row: Awaited<ReturnType<typeof loadRunConnections>>[number]) {
  return {
    id: row.id,
    connectorId: row.connectorId,
    externalId: row.provider,
    displayName: row.displayName,
    providerRef: row.providerRef ?? undefined,
    ...(row.spaceLabel ? { spaceId: row.spaceId, spaceLabel: row.spaceLabel } : {}),
  };
}
