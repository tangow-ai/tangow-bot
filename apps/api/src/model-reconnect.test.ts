import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore, PiOAuthLogins } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import { bootstrapUserSpace, createSpaceForMember } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

function client(prisma: RouterDeps["prisma"], actor: Omit<Actor, "isDeploymentOwner">) {
  const oauthLogins = new PiOAuthLogins(async (_, __, interaction) => {
    interaction.notify({
      type: "device_code",
      userCode: "CODE",
      verificationUri: "https://example.test/device",
    });
    return {
      type: "oauth",
      access: "test-access",
      refresh: "test-refresh",
      expires: Date.now() + 3_600_000,
    };
  });
  const router = createRouter({
    prisma,
    oauthLogins,
    secrets: new EncryptedSecretStore("test-encryption-key"),
  } as RouterDeps);
  const { models } = createRouterClient(router, {
    context: { actor: { ...actor, isDeploymentOwner: false } },
  });
  const signIn = async () => {
    const { loginId } = await models.beginOAuth({ provider: "openai-codex", modelId: "gpt-6-sol" });
    return models.finishOAuth({ loginId });
  };
  return { models, signIn };
}

it("lists broken credentials until the same connection is replaced by OAuth or a key", async () => {
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const id = "member";
  const email = "member@example.test";
  await prisma.user.create({ data: { id, name: id, email } });
  const { spaceId } = await bootstrapUserSpace(
    prisma,
    { id },
    {
      signupsEnabled: "true",
      signupAllowlist: undefined,
    },
  );
  const { models, signIn } = client(prisma, { userId: id, spaceId, email });
  const chatgpt = await signIn();
  const key = await models.connect({ provider: "anthropic", apiKey: "test-previous" });
  await prisma.userModelCredential.updateMany({
    where: { userId: id },
    data: { authFailedAt: new Date() },
  });
  expect(await models.credentials()).toEqual(
    expect.arrayContaining([
      { ...chatgpt, needsReconnect: true },
      { ...key, needsReconnect: true },
    ]),
  );
  expect(await signIn()).toEqual(chatgpt);
  expect(await models.credentials()).toContainEqual({ ...key, needsReconnect: true });
  expect(await models.connect({ provider: "anthropic", apiKey: "test-replaced" })).toEqual(key);
  expect(await models.credentials()).toEqual(expect.arrayContaining([chatgpt, key]));
}, 60_000);

it("signs in again to the connection that the space uses, and touches no other", async () => {
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const member = workerFixture(prisma);
  await member.seedOwner();
  const stranger = workerFixture(prisma);
  await stranger.seedOwner();
  const spaceId = await member.seedSpace();
  const otherSpaceId = await member.seedSpace();
  for (const id of [spaceId, otherSpaceId]) await member.seedMembership(id);
  const { userId } = member;
  const { signIn } = client(prisma, { userId, spaceId, email: "member@example.test" });
  const used = await signIn();
  const connection = (id: string, owner: string, day: number) => ({
    id,
    userId: owner,
    provider: "openai-codex",
    label: id,
    secretId: id,
    authFailedAt: new Date(0),
    updatedAt: new Date(Date.UTC(2100, 0, day)),
  });
  await prisma.userModelCredential.createMany({
    data: [connection("unused", userId, 1), connection("stranger", stranger.userId, 2)],
  });
  await prisma.spaceModelPreference.create({
    data: { spaceId: otherSpaceId, userId, credentialId: "unused", isDefault: true },
  });
  await prisma.userModelCredential.update({
    where: { id: used.id },
    data: { authFailedAt: new Date() },
  });
  const others = () =>
    prisma.userModelCredential.findMany({
      where: { id: { not: used.id } },
      include: { preferences: true },
      orderBy: { id: "asc" },
    });
  const before = await others();

  expect(await signIn()).toEqual(used);
  expect(
    await prisma.userModelCredential.findUniqueOrThrow({ where: { id: used.id } }),
  ).toMatchObject({ authFailedAt: null });
  expect(await others()).toEqual(before);
}, 60_000);

it("replaces the key of the model server that the form shows, and keeps the other server", async () => {
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const member = workerFixture(prisma);
  await member.seedOwner();
  const { userId } = member;
  const [spaceId, otherSpaceId] = [await member.seedSpace(), await member.seedSpace()];
  for (const id of [spaceId, otherSpaceId]) await member.seedMembership(id);
  const email = "member@example.test";
  const provider = "openai-compatible";
  const { models } = client(prisma, { userId, spaceId, email });
  const elsewhere = client(prisma, { userId, spaceId: otherSpaceId, email }).models;
  const used = await models.connect({
    provider,
    baseUrl: "http://localhost:1111/v1",
    modelId: "used",
    apiKey: "test-used",
  });
  // An account can hold a second server from before connections belonged to the person.
  const { secretId } = await prisma.userModelCredential.findUniqueOrThrow({
    where: { id: used.id },
  });
  await prisma.userModelCredential.create({
    data: { id: "other", userId, provider, label: "other", secretId },
  });
  await prisma.spaceModelPreference.create({
    data: { spaceId: otherSpaceId, userId, credentialId: "other", isDefault: true },
  });
  await elsewhere.connect({
    provider,
    baseUrl: "http://localhost:2222/v1",
    modelId: "other",
    apiKey: "test-other",
  });

  const [shown] = await models.credentials();
  expect(shown).toMatchObject({ id: used.id, baseUrl: "http://localhost:1111/v1" });
  await models.connect({
    provider,
    baseUrl: shown!.baseUrl,
    modelId: shown!.modelId,
    apiKey: "test-replaced",
  });
  expect(await models.credentials()).toEqual([
    expect.objectContaining({ id: used.id, baseUrl: "http://localhost:1111/v1" }),
    expect.objectContaining({ id: "other", baseUrl: "http://localhost:2222/v1" }),
  ]);

  await elsewhere.setDefault({ provider, modelId: "other-2" });
  expect((await elsewhere.credentials())[0]).toMatchObject({
    id: "other",
    baseUrl: "http://localhost:2222/v1",
    modelId: "other-2",
    isDefault: true,
  });

  // A new space copies every preference with one date.
  await prisma.spaceModelPreference.update({
    where: { spaceId_userId_credentialId: { spaceId, userId, credentialId: used.id } },
    data: { isDefault: false },
  });
  await prisma.spaceModelPreference.create({
    data: { spaceId, userId, credentialId: "other", modelId: "other" },
  });
  const { id: newSpaceId } = await createSpaceForMember(prisma, {
    currentSpaceId: spaceId,
    userId,
    name: "New",
  });
  const copied = client(prisma, { userId, spaceId: newSpaceId, email }).models;
  const [first] = await copied.credentials();
  await copied.connect({
    provider,
    baseUrl: first!.baseUrl,
    modelId: first!.modelId,
    apiKey: "test-copied",
  });
  expect(new Set((await copied.credentials()).map(({ baseUrl }) => baseUrl))).toEqual(
    new Set(["http://localhost:1111/v1", "http://localhost:2222/v1"]),
  );
}, 60_000);
