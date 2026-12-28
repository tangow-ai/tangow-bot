import { spaceLabel } from "@tangow/core";
import type { Prisma } from "./client.js";
import { personSpaces } from "./primary-bot.js";

export async function nightApps(db: Prisma.TransactionClient, userId: string) {
  const spaces = await personSpaces(db, userId);
  const scope = { userId, spaceId: { in: spaces.map((s) => s.id) } };
  const select = { id: true, spaceId: true, nightRead: true };
  const [accounts, servers] = await Promise.all([
    db.connection.findMany({
      where: { ...scope, status: "connected" },
      select: { ...select, displayName: true },
    }),
    db.mcpServer.findMany({
      where: { ...scope, enabled: true },
      select: { ...select, name: true },
    }),
  ]);
  const labels = new Map(spaces.map((s) => [s.id, spaceLabel(s) ?? s.name]));
  return [
    ...accounts.map(({ displayName, ...row }) => ({
      ...row,
      kind: "connection" as const,
      name: displayName,
    })),
    ...servers.map((row) => ({ ...row, kind: "mcp" as const })),
  ]
    .map((row) => ({ ...row, space: labels.get(row.spaceId)! }))
    .sort(
      (a, b) =>
        a.space.localeCompare(b.space) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
}

export async function visibleObservations(db: Prisma.TransactionClient, userId: string) {
  const rows = await db.observation.findMany({
    where: { userId, dismissedAt: null, user: { dreamOn: true } },
    orderBy: { lastSeenAt: "desc" },
  });
  if (!rows.length) return [];
  const apps = new Map(
    (await nightApps(db, userId)).filter((a) => a.nightRead).map((a) => [a.id, a.name]),
  );
  return rows
    .filter((r) => r.seenIn.length && r.seenIn.every((id) => apps.has(id)))
    .map((row) => ({ ...row, apps: row.seenIn.map((id) => apps.get(id)!) }));
}
