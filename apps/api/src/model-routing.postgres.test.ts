import { randomUUID } from "node:crypto";
import { RPCHandler } from "@orpc/server/fetch";
import { EncryptedSecretStore } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import type { Prisma, PrismaClient } from "@tangow/db";
import { createDb, findModelCategories, setModelCategory } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("model category settings (PostgreSQL)", () => {
  const suffix = randomUUID();
  const secrets = new EncryptedSecretStore("test-routing-encryption-key");
  const userId = `routing-user-${suffix}`;
  const otherUserId = `routing-other-${suffix}`;
  const organizationId = `routing-org-${suffix}`;
  const spaceId = `routing-space-${suffix}`;
  const otherSpaceId = `routing-other-space-${suffix}`;
  const actor: Actor = { userId, spaceId, email: "routing@example.test", isDeploymentOwner: false };
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let handler: RPCHandler<{ actor: Actor | null }>;
  let credentialId: string;
  let otherCredentialId: string;

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    for (const id of [userId, otherUserId]) {
      await prisma.user.create({
        data: { id, name: "Routing test", email: `${id}@example.test`, emailVerified: false },
      });
    }
    await prisma.organization.create({
      data: {
        id: organizationId,
        name: "Routing test",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    for (const id of [spaceId, otherSpaceId]) {
      await prisma.space.create({
        data: { id, organizationId, name: "Routing test", createdByUserId: userId },
      });
    }
    for (const id of [userId, otherUserId]) {
      await prisma.member.create({
        data: {
          id: randomUUID(),
          organizationId,
          userId: id,
          role: "member",
          createdAt: new Date(),
        },
      });
      for (const sid of [spaceId, otherSpaceId]) {
        await prisma.spaceMember.create({
          data: {
            id: randomUUID(),
            organizationId,
            spaceId: sid,
            userId: id,
            createdAt: new Date(),
          },
        });
      }
    }
    await prisma.userModelCredential.create({
      data: {
        userId,
        provider: "scripted",
        label: "Older",
        secretId: "fake-old-secret",
        updatedAt: new Date(0),
      },
    });
    const credential = await prisma.userModelCredential.create({
      data: { userId, provider: "scripted", label: "Test", secretId: "fake-secret" },
    });
    credentialId = credential.id;
    const other = await prisma.userModelCredential.create({
      data: {
        userId: otherUserId,
        provider: "anthropic",
        label: "Other",
        secretId: "fake-other-secret",
      },
    });
    otherCredentialId = other.id;
    handler = new RPCHandler(
      createRouter({
        prisma,
        secrets,
        env: {
          agentRuntime: "scripted",
          sandboxProvider: "fake",
          defaultProvider: "scripted",
          defaultModel: "scripted",
        },
        decisionProviders: { resolve: async () => null },
      } as RouterDeps),
    );
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await close();
  });

  async function rpc(method: string, input?: unknown, caller: Actor | null = actor) {
    const { response } = await handler.handle(
      new Request(`http://localhost/rpc/${method.includes("/") ? method : `models/${method}`}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      { prefix: "/rpc", context: { actor: caller } },
    );
    return { status: response!.status, body: await response!.json() };
  }

  it("saves a complete memory model only for the signed-in person across spaces", async () => {
    const model = { provider: "scripted", modelId: "scripted" };
    const update = (input: unknown, caller: Actor | null = actor) =>
      rpc("preferences/update", input, caller);
    const other = { ...actor, userId: otherUserId };
    expect((await update({ memoryModel: model }, null)).status).toBe(401);
    expect((await update({ memoryModel: model }, other)).status).toBe(400);
    expect((await update({ memoryModel: { provider: "scripted" } })).status).toBe(400);
    expect((await update({ memoryModel: { ...model, modelId: "gone" } })).status).toBe(400);
    expect(
      (await update({ memoryModel: { provider: "codex", modelId: "gpt-6-sol" } })).status,
    ).toBe(400);
    expect(
      (await update({ memoryModel: model, userId: otherUserId })).body.json.memoryModel,
    ).toEqual(model);
    expect(
      (await update({ locale: "en" }, { ...actor, spaceId: otherSpaceId })).body.json.memoryModel,
    ).toEqual(model);
    expect((await update({}, other)).body.json.memoryModel).toBeNull();
    await expect(
      prisma.user.update({ where: { id: userId }, data: { memoryModelId: null } }),
    ).rejects.toThrow("user_memory_model_pair");
    expect((await update({ nightModel: { ...model, modelId: "gone" } })).status).toBe(400);
    expect((await update({ nightModel: model, memoryModel: null })).body.json).toMatchObject({
      memoryModel: null,
      dreamOn: false,
      nightModel: model,
      nightStartedAt: null,
      nightEndedAt: null,
      nightFailed: false,
    });
    expect((await update({ nightModel: null })).body.json.nightModel).toBeNull();
  });

  it("names only current bots the caller can use after a failed night review", async () => {
    const add = (id: string, owner: string, data: Partial<Prisma.BotUncheckedCreateInput> = {}) =>
      prisma.bot.create({
        data: { id, name: id, userId: owner, spaceId, color: "blue", ...data },
      });
    await add("Unread", userId);
    await add("Archived", userId, { archivedAt: new Date() });
    await add("Foreign", otherUserId);
    await add("Shared", otherUserId, { visibility: "space" });
    const left = await prisma.space.create({
      data: { id: randomUUID(), organizationId, name: "Left", createdByUserId: otherUserId },
    });
    await add("Left", otherUserId, { visibility: "space", spaceId: left.id });
    await prisma.user.update({
      where: { id: userId },
      data: {
        nightFailed: true,
        nightFailedBotIds: ["Unread", "Archived", "Foreign", "Shared", "Left", "Deleted"],
      },
    });
    expect((await rpc("preferences/update", {})).body.json.nightFailedBots).toEqual([
      "Shared",
      "Unread",
    ]);
  });

  it("requires a working connection for memory while keeping Auto assignments editable", async () => {
    const model = { provider: "scripted", modelId: "scripted" };
    const where = { id: credentialId };
    await prisma.userModelCredential.update({ where, data: { authFailedAt: new Date() } });
    try {
      expect((await rpc("preferences/update", { memoryModel: model })).status).toBe(400);
      expect((await rpc("setCategory", { category: "fast", ...model })).status).toBe(200);
    } finally {
      await prisma.userModelCredential.update({ where, data: { authFailedAt: null } });
      await rpc("clearCategory", { category: "fast" });
    }
  });

  it("accepts only a custom model saved on the caller's connection in this space", async () => {
    const memoryModel = { provider: "openai-compatible", modelId: "private-model" };
    const custom = await prisma.userModelCredential.create({
      data: { userId, provider: memoryModel.provider, label: "Test", secretId: "fake-custom" },
    });
    await prisma.spaceModelPreference.create({
      data: { userId, spaceId, credentialId: custom.id, modelId: memoryModel.modelId },
    });
    expect((await rpc("preferences/update", { memoryModel })).status).toBe(200);
    expect(
      (await rpc("preferences/update", { memoryModel }, { ...actor, spaceId: otherSpaceId }))
        .status,
    ).toBe(400);
    expect(
      (await rpc("preferences/update", { memoryModel: { ...memoryModel, modelId: "unknown" } }))
        .status,
    ).toBe(400);
  });

  it("hides an old Pi OAuth login until the member replaces it with an Anthropic key", async () => {
    const caller = { ...actor, userId: otherUserId };
    const secret = await secrets.put(
      JSON.stringify({
        type: "oauth",
        access: "test-access",
        refresh: "test-refresh",
        expires: 123,
      }),
      { ...caller, operationId: "test", traceId: "test", signal: new AbortController().signal },
      "fake-other-secret",
    );
    await prisma.secret.create({
      data: { id: secret.id, ciphertext: secret.ciphertext, userId: caller.userId, kind: "model" },
    });
    expect((await rpc("credentials", {}, caller)).body.json).toEqual([]);
    const connection = { provider: "anthropic", apiKey: "sk-ant-test-replace-oauth" };
    expect((await rpc("connect", connection, caller)).status).toBe(200);
    expect((await rpc("credentials", {}, caller)).body.json).toMatchObject([
      { provider: "anthropic", hasKey: true },
    ]);
  });

  it("upserts category settings and exposes Auto only in the active member's Space", async () => {
    expect((await rpc("routing")).body.json).toMatchObject({
      auto: false,
      claudeAutoAvailable: false,
      categories: [],
    });
    expect(
      (
        await rpc("setCategory", {
          category: "fast",
          provider: "scripted",
          modelId: "scripted",
          thinkingLevel: "low",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await rpc("setCategory", {
          category: "fast",
          provider: "scripted",
          modelId: "scripted",
          thinkingLevel: "high",
        })
      ).status,
    ).toBe(200);
    expect((await rpc("setAuto", { enabled: true })).status).toBe(200);
    const listed = (await rpc("routing")).body.json;
    expect(listed).toMatchObject({
      auto: true,
      categories: [
        { category: "fast", provider: "scripted", modelId: "scripted", thinkingLevel: "high" },
      ],
    });
    expect(
      (await rpc("routing", undefined, { ...actor, spaceId: otherSpaceId })).body.json,
    ).toMatchObject({ auto: false, categories: [] });
    expect(
      (await rpc("routing", undefined, { ...actor, userId: otherUserId })).body.json,
    ).toMatchObject({ auto: false, categories: [] });
    expect(await findModelCategories(prisma, actor)).toMatchObject([{ credentialId }]);
    expect(
      (await rpc("clearCategory", { category: "fast" }, { ...actor, spaceId: otherSpaceId }))
        .status,
    ).toBe(200);
    expect(await findModelCategories(prisma, actor)).toHaveLength(1);
    expect(
      (await rpc("setCategory", { category: "fast", provider: "scripted", modelId: "scripted" }))
        .status,
    ).toBe(200);
    expect((await rpc("routing")).body.json.categories).toEqual([
      { category: "fast", provider: "scripted", modelId: "scripted", thinkingLevel: null },
    ]);
    expect((await rpc("clearCategory", { category: "fast" })).status).toBe(200);
    expect((await rpc("setAuto", { enabled: false })).status).toBe(200);
    expect((await rpc("routing")).body.json).toMatchObject({ auto: false, categories: [] });
  });

  it("rejects another user's connection and unknown models without saving an assignment", async () => {
    expect(
      (
        await rpc(
          "setCategory",
          { category: "complex", provider: "scripted", modelId: "scripted" },
          { ...actor, userId: otherUserId },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await rpc("setCategory", {
          category: "complex",
          provider: "scripted",
          modelId: "unknown-model",
        })
      ).status,
    ).toBe(400);
    await expect(
      setModelCategory(prisma, actor, {
        category: "complex",
        credentialId: otherCredentialId,
        modelId: "other",
      }),
    ).rejects.toThrow();
    expect((await rpc("setAuto", { enabled: true }, null)).status).toBe(401);
    expect(await findModelCategories(prisma, actor)).toEqual([]);
  });

  it("removes assignments when the connection or Space membership is deleted", async () => {
    await setModelCategory(prisma, actor, {
      category: "everyday",
      credentialId,
      modelId: "scripted",
    });
    await setModelCategory(
      prisma,
      { ...actor, spaceId: otherSpaceId },
      { category: "fast", credentialId, modelId: "scripted" },
    );
    await prisma.spaceMember.delete({
      where: { spaceId_userId: { spaceId: otherSpaceId, userId } },
    });
    expect(await findModelCategories(prisma, { ...actor, spaceId: otherSpaceId })).toEqual([]);
    await prisma.userModelCredential.delete({ where: { id: credentialId } });
    expect((await rpc("routing")).body.json.categories).toEqual([]);
  });
});
