import { CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { bootstrapUserSpace } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { codexHarness } from "./codex-harness.js";
import { loadProviderOAuth, parseModelSecret } from "./pi-oauth.js";
import { EncryptedSecretStore } from "./secrets.js";

const secretStore = new EncryptedSecretStore("test-encryption-key");
const hour = 3_600_000;
let database: PgliteDatabase;
let people = 0;

beforeAll(async () => {
  database = await openPgliteDatabase();
}, 60_000);

afterAll(() => database.close());

async function member() {
  const { prisma } = database;
  const id = `codex-${++people}`;
  await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
  const signups = { signupsEnabled: "true", signupAllowlist: undefined };
  const scope = { userId: id, ...(await bootstrapUserSpace(prisma, { id }, signups)) };
  const secrets: string[] = [];
  return {
    /** A ChatGPT sign-in, optionally picked for a model in this Space. */
    async connect(
      access: string,
      choice?: { modelId: string; isDefault: boolean },
      expires = hour,
    ) {
      const stored = await secretStore.put(
        JSON.stringify({
          type: "oauth",
          refresh: "test-refresh",
          access,
          expires: Date.now() + expires,
        }),
        { ...scope, operationId: "test", traceId: "test", signal: new AbortController().signal },
      );
      secrets.push(stored.id);
      await prisma.secret.create({
        data: {
          id: stored.id,
          userId: id,
          spaceId: null,
          kind: "model",
          ciphertext: stored.ciphertext,
        },
      });
      const credential = await prisma.userModelCredential.create({
        data: { userId: id, provider: "openai-codex", label: access, secretId: stored.id },
      });
      if (choice)
        await prisma.spaceModelPreference.create({
          data: { spaceId: scope.spaceId, userId: id, credentialId: credential.id, ...choice },
        });
    },
    access(modelId?: string) {
      const model = modelId ? { provider: "openai-codex", modelId } : null;
      return codexHarness.models.access({ prisma, secretStore }, scope, { mode: "fixed", model });
    },
    async saved() {
      const row = await prisma.secret.findUniqueOrThrow({ where: { id: secrets[0] } });
      return parseModelSecret(secretStore.load(row.ciphertext, row.id));
    },
  };
}

function refreshWith(refresh: () => Promise<unknown>) {
  const oauth = loadProviderOAuth("openai-codex");
  if (!oauth) throw new Error("Missing ChatGPT sign-in");
  const spy = vi.spyOn(oauth, "refresh").mockImplementation(refresh as typeof oauth.refresh);
  onTestFinished(() => spy.mockRestore());
}

it("asks for ChatGPT when the member has no connection, whoever else has one", async () => {
  await (await member()).connect("test-stranger");
  await expect((await member()).access()).resolves.toEqual({ error: CODEX_SIGN_IN_REQUIRED });
});

it("uses the ChatGPT account the member picked in this Space, as Pi does", async () => {
  const chatgpt = await member();
  await chatgpt.connect("test-default", { modelId: "gpt-6-sol", isDefault: true });
  await chatgpt.connect("test-luna", { modelId: "gpt-6-luna", isDefault: false });
  await chatgpt.connect("test-newest");
  await (await member()).connect("test-stranger");
  await expect(chatgpt.access()).resolves.toEqual({ apiKey: "test-default" });
  await expect(chatgpt.access("gpt-6-sol")).resolves.toEqual({ apiKey: "test-default" });
  await expect(chatgpt.access("gpt-6-luna")).resolves.toEqual({ apiKey: "test-luna" });
});

it("refreshes an expired token and keeps the rotated one", async () => {
  refreshWith(async () => ({
    type: "oauth",
    access: "test-rotated",
    refresh: "test-refresh-2",
    expires: Date.now() + hour,
  }));
  const chatgpt = await member();
  await chatgpt.connect("test-expired", { modelId: "gpt-6-sol", isDefault: true }, -hour);
  await expect(chatgpt.access()).resolves.toEqual({ apiKey: "test-rotated" });
  await expect(chatgpt.saved()).resolves.toMatchObject({
    kind: "oauth",
    credential: { access: "test-rotated" },
  });
});

it("asks for ChatGPT again when the refresh fails", async () => {
  refreshWith(async () => {
    throw new Error("invalid_grant");
  });
  const chatgpt = await member();
  await chatgpt.connect("test-expired", { modelId: "gpt-6-sol", isDefault: true }, -hour);
  await expect(chatgpt.access()).resolves.toEqual({ error: CODEX_SIGN_IN_REQUIRED });
});
