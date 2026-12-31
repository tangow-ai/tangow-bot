import type { Actor } from "@tangow/contracts";
import type { PrismaClient } from "./client.js";

/** What a scoped lookup throws when the caller may not see the resource; any other message marks a server invariant. */
export const RESOURCE_NOT_FOUND = "Resource not found";

export class IsolationError extends Error {
  constructor(message = RESOURCE_NOT_FOUND) {
    super(message);
    this.name = "IsolationError";
  }
}

/** Unique (spaceId, userId, name) collision when renaming a bot section. */
export class BotSectionNameConflictError extends Error {
  constructor(message = "Section name already used") {
    super(message);
    this.name = "BotSectionNameConflictError";
  }
}

/** `email` is the one on the user row the caller's session was just verified against. */
export async function requireMembership(
  prisma: PrismaClient,
  userId: string,
  email: string,
  requestedSpaceId?: string | null,
): Promise<Actor> {
  const findMembership = (spaceId?: string | null) =>
    prisma.spaceMember.findFirst({
      where: { userId, ...(spaceId ? { spaceId } : {}) },
      orderBy: [{ space: { isDefault: "desc" } }, { createdAt: "asc" }, { id: "asc" }],
      select: { userId: true, spaceId: true },
    });
  // A selection gone stale (removed, or the Space or its owner deleted) lands in the user's own
  // Space instead of locking out every request; the client follows the Space bootstrap returns.
  const findMembershipOrOwn = async () =>
    (requestedSpaceId ? await findMembership(requestedSpaceId) : null) ?? (await findMembership());
  const [membership, settings] = await Promise.all([
    findMembershipOrOwn(),
    prisma.deploymentSettings.findUnique({
      where: { id: "default" },
      select: { ownerUserId: true },
    }),
  ]);
  if (!membership) {
    throw new IsolationError("No personal space");
  }
  return {
    userId: membership.userId,
    spaceId: membership.spaceId,
    email,
    isDeploymentOwner: settings?.ownerUserId === membership.userId,
  };
}

export function scoped<T extends { spaceId: string; userId?: string }>(
  actor: Actor,
  record: T | null,
): T {
  if (!record || record.spaceId !== actor.spaceId) {
    throw new IsolationError();
  }
  if (record.userId && record.userId !== actor.userId) {
    throw new IsolationError();
  }
  return record;
}
