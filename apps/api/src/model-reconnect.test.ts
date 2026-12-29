import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore, PiOAuthLogins } from "@tangow/adapters";
import { bootstrapUserSpace } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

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
  const actor = { userId: id, spaceId, email, isDeploymentOwner: false };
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
  const { models } = createRouterClient(router, { context: { actor } });
  const signIn = async () => {
    const { loginId } = await models.beginOAuth({ provider: "openai-codex", modelId: "gpt-6-sol" });
    return models.finishOAuth({ loginId });
  };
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
