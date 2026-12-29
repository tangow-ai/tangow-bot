import type { PrismaClient } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { describe, expect, it, vi } from "vitest";
import { mergeConnectedPlugins } from "./composio-connector.js";
import { persistLivePluginConnections, selectRunConnections } from "./executor.js";
import { loadRunConnections } from "./run-connections.js";

describe("run connection selection", () => {
  it("uses synchronized account statuses in the current run", async () => {
    const rows = [
      { id: "gmail", provider: "gmail", status: "error" },
      { id: "slack", provider: "slack", status: "revoked" },
      { id: "slack-old", provider: "slack", status: "revoked" },
      { id: "gmail-duplicate", provider: "gmail", status: "pending" },
    ].map((row) => ({ ...row, connectorId: "composio", displayName: row.provider }));
    const prisma = {
      connection: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
    } as unknown as PrismaClient;
    const liveSlugs = ["gmail", "slack"];

    await persistLivePluginConnections(
      prisma,
      { userId: "user", spaceId: "space" },
      rows,
      liveSlugs,
    );

    expect(rows.map((row) => row.status)).toEqual(["connected", "connected", "revoked", "revoked"]);
    expect(
      selectRunConnections(
        rows,
        mergeConnectedPlugins(rows, liveSlugs).map((row) => row.provider),
      ),
    ).toEqual([rows[0], rows[1]]);
  });

  it("does not recover a revoked account when persistence fails", async () => {
    const rows = [
      {
        id: "slack",
        connectorId: "composio",
        provider: "slack",
        displayName: "Slack",
        status: "revoked",
      },
    ];
    const prisma = {
      connection: { updateMany: vi.fn().mockRejectedValue(new Error("database unavailable")) },
    } as unknown as PrismaClient;
    await expect(
      persistLivePluginConnections(prisma, { userId: "user", spaceId: "space" }, rows, ["slack"]),
    ).rejects.toThrow("database unavailable");
    expect(selectRunConnections(rows, ["slack"])).toEqual([]);
  });

  it("does not send revoked accounts alongside a reconnected toolkit", () => {
    const oldAccount = {
      connectorId: "composio",
      provider: "youtube",
      status: "revoked",
      providerRef: "ca_old",
    };
    const currentAccount = { ...oldAccount, status: "connected", providerRef: "ca_current" };
    expect(selectRunConnections([oldAccount, currentAccount], ["youtube"])).toEqual([
      currentAccount,
    ]);
  });

  it("preserves live connection recovery and connected accounts from other providers", () => {
    const pending = { connectorId: "composio", provider: "youtube", status: "pending" };
    const revoked = { ...pending, status: "revoked" };
    const other = { connectorId: "mcp", provider: "youtube", status: "connected" };
    const disconnected = { ...other, status: "error" };
    expect(selectRunConnections([pending, revoked, other, disconnected], ["youtube"])).toEqual([
      pending,
      other,
    ]);
  });
});

describe("a primary bot's connections", () => {
  it("adds its person's live accounts from their other spaces, each with its space", async () => {
    const database = await openPgliteDatabase();
    const { prisma } = database;
    const joined = new Date();
    for (const id of ["me", "mate"]) {
      await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
    }
    for (const { id, org, name, isDefault, deletingAt, member = true } of [
      { id: "home", org: "Me", name: "Home", isDefault: true },
      { id: "general", org: "Acme", name: "General" },
      { id: "gone", org: "Gone", name: "Old", deletingAt: joined },
      { id: "left", org: "Elsewhere", name: "Other", member: false },
    ]) {
      const organizationId = `org-${id}`;
      await prisma.organization.create({
        data: { id: organizationId, name: org, slug: organizationId, createdAt: joined },
      });
      await prisma.space.create({
        data: { id, organizationId, name, isDefault: !!isDefault, deletingAt },
      });
      if (!member) continue;
      await prisma.member.create({
        data: { id: `m-${id}`, organizationId, userId: "me", role: "owner", createdAt: joined },
      });
      await prisma.spaceMember.create({
        data: { id: `sm-${id}`, spaceId: id, organizationId, userId: "me", createdAt: joined },
      });
    }
    const rows: Array<[string, string, string, string | null, string?]> = [
      // [id, spaceId, status, providerRef, connectorId]
      ["home-pending", "home", "pending", null],
      ["general-gmail", "general", "connected", "ca-general"],
      ["general-pending", "general", "pending", "ca-pending"],
      ["general-no-ref", "general", "connected", null],
      ["general-legacy", "general", "connected", "gmail"],
      ["general-other", "general", "connected", "ref", "nango"],
      ["gone-gmail", "gone", "connected", "ca-gone"],
      ["left-gmail", "left", "connected", "ca-left"],
    ];
    for (const [id, spaceId, status, providerRef, connectorId = "composio"] of rows) {
      await prisma.connection.create({
        data: {
          id,
          spaceId,
          userId: "me",
          connectorId,
          provider: "gmail",
          displayName: "Gmail",
          status,
          providerRef,
        },
      });
    }
    await prisma.connection.create({
      data: {
        id: "mate-gmail",
        spaceId: "general",
        userId: "mate",
        provider: "gmail",
        displayName: "Gmail",
        status: "connected",
        providerRef: "ca-mate",
      },
    });
    const run = { userId: "me", spaceId: "home" };

    expect(
      (await loadRunConnections(prisma, run, true)).map((row) => [row.id, row.spaceLabel]),
    ).toEqual([
      ["general-gmail", "Acme · General"],
      ["home-pending", undefined],
    ]);
    expect((await loadRunConnections(prisma, run, false)).map((row) => row.id)).toEqual([
      "home-pending",
    ]);
    await database.close();
  });
});
