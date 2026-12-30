import { randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { Actor } from "@tangow/contracts";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { applyMigration, migrationNames, openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { allowedAgentEnvironment } from "../../../packages/adapters/src/agent-environment.js";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const migration = "20261229080000_agent_secret_bots";
const selectorsMigration = "20261230000000_agent_secret_bot_selectors";
const put = vi.fn(async () => ({ id: randomUUID(), ciphertext: "test-ciphertext" }));
let database: PgliteDatabase;
let clientFor: (
  actor: Actor,
) => ReturnType<typeof createRouterClient<ReturnType<typeof createRouter>>>;
let owner: Actor;
let member: Actor;
let ownedBot: string;
let sharedBot: string;
let unavailableBots: string[];

beforeAll(async () => {
  const names = await migrationNames();
  database = await openPgliteDatabase(async (db) => {
    for (const name of names.filter((name) => name < migration)) await applyMigration(db, name);
    await db.exec(`
      INSERT INTO "user" ("id","name","email","updatedAt") VALUES ('legacy_user','U','legacy@example.test',now());
      INSERT INTO "organization" ("id","name","slug","createdAt") VALUES ('legacy_org','O','legacy',now());
      INSERT INTO "spaces" ("id","organizationId","name") VALUES ('legacy_space','legacy_org','S');
      INSERT INTO "secrets" ("id","userId","spaceId","ciphertext","kind")
        VALUES ('legacy_value','legacy_user','legacy_space','test-ciphertext','agent-environment');
      INSERT INTO "agent_secrets" ("id","spaceId","createdByUserId","secretId","name","updatedAt")
        VALUES ('legacy_secret','legacy_space','legacy_user','legacy_value','LEGACY_TOKEN',now());
    `);
    for (const name of names.filter((name) => name >= migration && name < selectorsMigration)) {
      await applyMigration(db, name);
    }
    await db.exec(`
      INSERT INTO "bots" ("id","spaceId","userId","name","color","updatedAt")
        VALUES ('legacy_bot','legacy_space','legacy_user','B','blue',now());
      INSERT INTO "secrets" ("id","userId","spaceId","ciphertext","kind")
        VALUES ('selected_value','legacy_user','legacy_space','test-ciphertext','agent-environment');
      INSERT INTO "agent_secrets" ("id","spaceId","createdByUserId","secretId","name","updatedAt")
        VALUES ('selected_secret','legacy_space','legacy_user','selected_value','SELECTED_TOKEN',now());
      INSERT INTO "agent_secret_bots" ("secretId","botId") VALUES ('selected_secret','legacy_bot');
    `);
    for (const name of names.filter((name) => name >= selectorsMigration)) {
      await applyMigration(db, name);
    }
  });
  const { prisma } = database;
  const fixture = workerFixture(prisma);
  const teammate = workerFixture(prisma);
  await fixture.seedOwner();
  await teammate.seedOwner();
  const spaceId = await fixture.seedSpace();
  await fixture.seedMembership(spaceId);
  const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
  const membership = {
    organizationId,
    userId: teammate.userId,
    role: "member",
    createdAt: new Date(),
  };
  await prisma.member.create({ data: { ...membership, id: "teammate" } });
  await prisma.spaceMember.create({ data: { ...membership, id: "teammate-space", spaceId } });
  const actor = (userId: string): Actor => ({
    userId,
    spaceId,
    email: `${userId}@example.test`,
    isDeploymentOwner: false,
  });
  owner = actor(fixture.userId);
  member = actor(teammate.userId);
  ownedBot = (await fixture.seedBot(spaceId, null)).id;
  sharedBot = (await fixture.seedBot(spaceId, null, member.userId)).id;
  await prisma.bot.update({ where: { id: sharedBot }, data: { visibility: "space" } });
  const privateBot = await fixture.seedBot(spaceId, null, member.userId);
  const archivedBot = await fixture.seedBot(spaceId, null);
  await prisma.bot.update({ where: { id: archivedBot.id }, data: { archivedAt: new Date() } });
  const foreignBot = await fixture.seedBot(await fixture.seedSpace(), null);
  unavailableBots = [privateBot.id, archivedBot.id, foreignBot.id];

  const router = createRouter({
    prisma,
    secrets: { put },
    env: { agentRuntime: "worker", sandboxProvider: "fake" },
  } as unknown as RouterDeps);
  clientFor = (actor) => createRouterClient(router, { context: { actor } });
}, 60_000);

afterAll(() => database?.close());

it("preserves all-bot access for an existing environment secret during migration", async () => {
  await expect(
    database.prisma.agentSecret.findUnique({
      where: { id: "legacy_secret" },
      select: { allBots: true, secretId: true },
    }),
  ).resolves.toEqual({ allBots: true, secretId: "legacy_value" });
});

it("preserves the selector of an existing bot grant during migration", async () => {
  await expect(
    database.prisma.agentSecretBot.findUnique({
      where: { secretId_botId: { secretId: "selected_secret", botId: "legacy_bot" } },
    }),
  ).resolves.toEqual({
    secretId: "selected_secret",
    botId: "legacy_bot",
    selectedByUserId: "legacy_user",
  });
});

it("starts with no bots and preserves or replaces the selection when the value changes", async () => {
  const api = clientFor(owner).agentSecrets;
  const name = "ACME_TOKEN";
  const created = await api.put({ name, value: "first-test-value" });
  expect(created.bots).toEqual([]);

  await expect(
    api.put({ name, value: "second-test-value", bots: [sharedBot] }),
  ).resolves.toMatchObject({ id: created.id, bots: [sharedBot] });
  await expect(api.put({ name, value: "third-test-value" })).resolves.toMatchObject({
    id: created.id,
    bots: [sharedBot],
  });
  await expect(
    api.put({ name, value: "fourth-test-value", bots: [ownedBot] }),
  ).resolves.toMatchObject({ id: created.id, bots: [ownedBot] });

  const writes = put.mock.calls.length;
  await expect(api.setBots({ id: created.id, bots: "all" })).resolves.toMatchObject({
    id: created.id,
    bots: "all",
  });
  await expect(api.list()).resolves.toContainEqual({
    id: created.id,
    name,
    bots: "all",
    createdAt: created.createdAt,
    updatedAt: expect.any(String),
  });
  expect(put).toHaveBeenCalledTimes(writes);
});

it("rejects private, archived and cross-space bots without changing the existing selection", async () => {
  const api = clientFor(owner).agentSecrets;
  const name = "RESTRICTED_TOKEN";
  const { id } = await api.put({ name, value: "example-value", bots: [ownedBot] });
  for (const botId of unavailableBots) {
    await expect(api.setBots({ id, bots: [botId] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.put({ name, value: "example-value", bots: [botId] })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  }
  await expect(api.list()).resolves.toContainEqual(
    expect.objectContaining({ id, bots: [ownedBot] }),
  );
});

it("rejects a create-only name collision without replacing the value or bots", async () => {
  const api = clientFor(owner).agentSecrets;
  const name = "OCCUPIED_TOKEN";
  const { id } = await api.put({ name, value: "kept-value", bots: [ownedBot], createOnly: true });
  const where = { id };
  const existing = await database.prisma.agentSecret.findUniqueOrThrow({ where });
  const spaceSecrets = { where: { spaceId: owner.spaceId, kind: "agent-environment" } };
  const count = await database.prisma.secret.count(spaceSecrets);

  await expect(
    api.put({ name, value: "other-value", bots: [], createOnly: true }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(database.prisma.agentSecret.findUniqueOrThrow({ where })).resolves.toEqual(existing);
  await expect(database.prisma.secret.count(spaceSecrets)).resolves.toBe(count);
  await expect(api.list()).resolves.toContainEqual(
    expect.objectContaining({ id, bots: [ownedBot] }),
  );
});

it("restricts every operation to the space owner", async () => {
  const ownApi = clientFor(owner).agentSecrets;
  const { id } = await ownApi.put({ name: "OWNER_TOKEN", value: "example-value" });
  const api = clientFor(member).agentSecrets;
  await expect(api.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(api.put({ name: "OWNER_TOKEN", value: "example-value" })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(api.setBots({ id, bots: "all" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(api.remove({ id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(ownApi.remove({ id })).resolves.toEqual({ ok: true });
});

it("keeps private bot grants and transfers visible grants when a co-owner saves the selection", async () => {
  const { prisma } = database;
  const spaceId = owner.spaceId;
  await prisma.spaceMember.update({
    where: { spaceId_userId: { spaceId, userId: member.userId } },
    data: { role: "owner" },
  });
  const otherPrivateBot = unavailableBots[0]!;
  const name = "TWO_OWNERS";
  const value = "example-value";
  const ownApi = clientFor(owner).agentSecrets;
  const otherApi = clientFor(member).agentSecrets;
  const { id } = await ownApi.put({ name, value, bots: [ownedBot, sharedBot] });
  const selectedBots = [ownedBot, sharedBot, otherPrivateBot].sort();
  await expect(otherApi.setBots({ id, bots: [sharedBot, otherPrivateBot] })).resolves.toMatchObject(
    { bots: selectedBots },
  );
  async function environmentFor(botId: string, userId: string) {
    const rows = await prisma.agentSecret.findMany({
      where: { id },
      select: {
        name: true,
        allBots: true,
        allowedBots: { where: { botId }, select: { selectedByUserId: true } },
      },
    });
    return allowedAgentEnvironment(prisma, { botId, userId, spaceId }, rows, { [name]: value });
  }
  await expect(environmentFor(ownedBot, owner.userId)).resolves.toEqual({ TWO_OWNERS: value });
  await expect(environmentFor(otherPrivateBot, member.userId)).resolves.toEqual({
    TWO_OWNERS: value,
  });
  await prisma.bot.update({ where: { id: sharedBot }, data: { visibility: "private" } });
  await expect(environmentFor(sharedBot, member.userId)).resolves.toEqual({ TWO_OWNERS: value });

  await prisma.bot.update({ where: { id: sharedBot }, data: { visibility: "space" } });
  await expect(ownApi.put({ name, value, bots: [ownedBot, sharedBot] })).resolves.toMatchObject({
    bots: selectedBots,
  });
  await expect(otherApi.put({ name, value })).resolves.toMatchObject({ bots: selectedBots });
  await expect(environmentFor(sharedBot, member.userId)).resolves.toEqual({ TWO_OWNERS: value });
  await prisma.bot.update({ where: { id: sharedBot }, data: { visibility: "private" } });
  await expect(environmentFor(sharedBot, member.userId)).resolves.toEqual({});
  await expect(environmentFor(otherPrivateBot, member.userId)).resolves.toEqual({
    TWO_OWNERS: value,
  });

  await expect(otherApi.setBots({ id, bots: "all" })).resolves.toMatchObject({ bots: "all" });
  await expect(otherApi.setBots({ id, bots: [otherPrivateBot] })).resolves.toMatchObject({
    bots: [otherPrivateBot],
  });
});
