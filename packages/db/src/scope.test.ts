import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bootstrapUserSpace } from "./bootstrap-user.js";
import type { PrismaClient } from "./client.js";
import type { PgliteDatabase } from "./pglite.test-support.js";
import { openPgliteDatabase } from "./pglite.test-support.js";
import { IsolationError, requireMembership } from "./scope.js";
import { createSpaceForMember } from "./spaces.js";

const env = { signupsEnabled: "true", signupAllowlist: undefined };

describe("requireMembership", () => {
  let database: PgliteDatabase;
  let prisma: PrismaClient;
  let ownerHome: string;
  let ownerSecond: string;
  let guestHome: string;

  beforeAll(async () => {
    database = await openPgliteDatabase();
    prisma = database.prisma;
    for (const id of ["owner", "guest", "homeless"]) {
      await prisma.user.create({ data: { id, name: id, email: `${id}@example.test` } });
    }
    ownerHome = (await bootstrapUserSpace(prisma, { id: "owner" }, env)).spaceId;
    guestHome = (await bootstrapUserSpace(prisma, { id: "guest" }, env)).spaceId;
    ownerSecond = (
      await createSpaceForMember(prisma, {
        currentSpaceId: ownerHome,
        userId: "owner",
        name: "Second",
      })
    ).id;
    // Older than the default one, so only `isDefault` can put the default first.
    await prisma.spaceMember.updateMany({
      where: { userId: "owner", spaceId: ownerSecond },
      data: { createdAt: new Date(0) },
    });
  });

  afterAll(async () => {
    await database?.close();
  });

  const resolve = (userId: string, spaceId?: string) =>
    requireMembership(prisma, userId, `${userId}@example.test`, spaceId);

  it("scopes the actor to an explicitly requested space", async () => {
    await expect(resolve("owner", ownerSecond)).resolves.toEqual({
      userId: "owner",
      spaceId: ownerSecond,
      email: "owner@example.test",
      isDeploymentOwner: true,
    });
  });

  it("puts someone who is not in the requested Space in their own", async () => {
    await expect(resolve("guest", ownerHome)).resolves.toEqual({
      userId: "guest",
      spaceId: guestHome,
      email: "guest@example.test",
      isDeploymentOwner: false,
    });
  });

  it("selects the default Space before older non-default memberships", async () => {
    await expect(resolve("owner")).resolves.toMatchObject({ spaceId: ownerHome });
    await expect(resolve("owner", "space-deleted")).resolves.toMatchObject({ spaceId: ownerHome });
  });

  it("rejects a user with no Space at all", async () => {
    await expect(resolve("homeless", ownerHome)).rejects.toBeInstanceOf(IsolationError);
  });

  it("rejects when the settings cannot be read, whether or not the membership can", async () => {
    // Vitest fails the run on an unhandled rejection, so a lookup left behind shows up here.
    const settings = vi
      .spyOn(prisma.deploymentSettings, "findUnique")
      .mockRejectedValue(new Error("settings unavailable"));
    try {
      await expect(resolve("owner")).rejects.toThrow("settings unavailable");
      const members = vi
        .spyOn(prisma.spaceMember, "findFirst")
        .mockRejectedValue(new Error("members unavailable"));
      try {
        await expect(resolve("owner", ownerSecond)).rejects.toThrow("unavailable");
      } finally {
        members.mockRestore();
      }
    } finally {
      settings.mockRestore();
    }
  });
});
