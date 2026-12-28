import { spaceLabel } from "@tangow/core";
import type { Prisma } from "./client.js";
import { personSpaces } from "./primary-bot.js";

export type NightAppName = (connectorId: string, provider: string) => string | undefined;

export async function nightApps(
  db: Prisma.TransactionClient,
  userId: string,
  appName?: NightAppName,
) {
  const spaces = await personSpaces(db, userId);
  const scope = { userId, spaceId: { in: spaces.map((s) => s.id) } };
  const select = { id: true, spaceId: true, nightRead: true };
  const [accounts, servers] = await Promise.all([
    db.connection.findMany({
      where: { ...scope, status: "connected" },
      select: { ...select, displayName: true, connectorId: true, provider: true },
    }),
    db.mcpServer.findMany({
      where: { ...scope, enabled: true },
      select: { ...select, name: true },
    }),
  ]);
  const byId = new Map(spaces.map((space) => [space.id, space]));
  return [
    ...accounts.map(({ displayName, connectorId, provider, ...row }) => {
      const name = appName?.(connectorId, provider) ?? displayName;
      return {
        ...row,
        kind: "connection" as const,
        name,
        ...(displayName !== name && { accountName: displayName }),
      };
    }),
    ...servers.map((row) => ({ ...row, kind: "mcp" as const })),
  ]
    .sort((a, b) => {
      const left = byId.get(a.spaceId)!;
      const right = byId.get(b.spaceId)!;
      return (
        Number(right.personal) - Number(left.personal) ||
        (spaceLabel(left) ?? left.name).localeCompare(spaceLabel(right) ?? right.name) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id)
      );
    })
    .map((row) => ({ ...row, space: byId.get(row.spaceId)!.name }));
}

export async function visibleObservations(
  db: Prisma.TransactionClient,
  userId: string,
  appName?: NightAppName,
) {
  const rows = await db.observation.findMany({
    where: { userId, dismissedAt: null, user: { dreamOn: true } },
    orderBy: { lastSeenAt: "desc" },
  });
  if (!rows.length) return [];
  const apps = new Map(
    (await nightApps(db, userId, appName)).filter((a) => a.nightRead).map((a) => [a.id, a.name]),
  );
  return rows
    .filter((r) => r.seenIn.length && r.seenIn.every((id) => apps.has(id)))
    .map((row) => ({ ...row, apps: [...new Set(row.seenIn.map((id) => apps.get(id)!))] }));
}
