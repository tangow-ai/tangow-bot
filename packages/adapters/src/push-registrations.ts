import { constants } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@tangow/db";
import { getLogger } from "@tangow/logging";

// Bound fan-out even when a phone is repeatedly reinstalled without signing out.
const MAX_DEVICES = 10;

export function pushTokenPath(dataDir: string, userId: string) {
  return path.join(dataDir, "push-tokens", `${userId}.txt`);
}

export async function importPushTokens(prisma: PrismaClient, dataDir: string) {
  const files = await readdir(path.join(dataDir, "push-tokens"), { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") getLogger().warn("Could not read legacy push registrations.");
      return [];
    },
  );
  const owners = new Map<string, string | null>();
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".txt")) continue;
    const userId = file.name.slice(0, -4);
    const token = await readFile(pushTokenPath(dataDir, userId), {
      encoding: "utf8",
      flag: constants.O_RDONLY | constants.O_NOFOLLOW,
    })
      .then((text) => text.trim())
      .catch(() => {
        getLogger().warn("Skipped an unreadable legacy push registration.");
        return "";
      });
    // A shared legacy address has no provable owner until the phone registers again.
    if (token && !token.includes("\0")) owners.set(token, owners.has(token) ? null : userId);
  }
  await prisma
    .$transaction(async (tx) => {
      const claimed = await tx.deploymentSettings.updateMany({
        where: { id: "default", pushTokensImported: false },
        data: { pushTokensImported: true },
      });
      if (!claimed.count || !owners.size) return;
      const users = await tx.user.findMany({
        where: { id: { in: [...owners.values()].filter((id) => id !== null) } },
        select: { id: true },
      });
      const existing = new Set(users.map(({ id }) => id));
      await tx.pushRegistration.createMany({
        data: [...owners].flatMap(([token, userId]) =>
          userId && existing.has(userId) ? [{ token, userId }] : [],
        ),
        skipDuplicates: true,
      });
    })
    .catch(registrationError);
}

function registrationError(): never {
  // Prisma diagnostics can include input values.
  throw new Error("Could not update push registrations.");
}

export async function savePushToken(
  prisma: PrismaClient,
  userId: string,
  sessionId: string,
  token: string,
) {
  await prisma
    .$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('push-registration'), hashtext(${userId}))`;
      // A session refreshes its address. A phone signing in again takes its address
      // with it, even across accounts. A fresh row fences late replies from Expo.
      await tx.pushRegistration.deleteMany({ where: { OR: [{ sessionId }, { token }] } });
      await tx.pushRegistration.create({ data: { userId, sessionId, token } });
      const excess = await tx.pushRegistration.findMany({
        where: { userId },
        orderBy: { id: "desc" },
        skip: MAX_DEVICES,
        select: { id: true },
      });
      if (excess.length) {
        await tx.pushRegistration.deleteMany({ where: { id: { in: excess.map(({ id }) => id) } } });
      }
    })
    .catch(registrationError);
}

// Older apps already unregister with the device's authenticated session.
export async function deletePushToken(prisma: PrismaClient, userId: string, sessionId: string) {
  await prisma
    .$transaction(async (tx) => {
      const removed = await tx.pushRegistration.deleteMany({ where: { userId, sessionId } });
      // An app left open across the upgrade can sign out before re-registering.
      // Stop the unclaimed legacy push rather than send private messages after logout.
      if (!removed.count) {
        await tx.pushRegistration.deleteMany({ where: { userId, sessionId: null } });
      }
    })
    .catch(registrationError);
}
