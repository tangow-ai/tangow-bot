import { CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { expect, it, onTestFinished, vi } from "vitest";
import { codexHarness } from "./codex-harness.js";
import { loadProviderOAuth, parseModelSecret } from "./pi-oauth.js";
import { EncryptedSecretStore } from "./secrets.js";

const scope = { userId: "member", spaceId: "space" };
const secretStore = new EncryptedSecretStore("test-encryption-key");

async function member(credential: { access: string; expires: number } | null) {
  const stored = credential
    ? await secretStore.put(
        JSON.stringify({ type: "oauth", refresh: "test-refresh", ...credential }),
        { ...scope, operationId: "test", traceId: "test", signal: new AbortController().signal },
      )
    : null;
  let row = stored && { id: stored.id, ciphertext: stored.ciphertext };
  const prisma = {
    userModelCredential: {
      findFirst: async () =>
        stored && { id: "chatgpt", provider: "openai-codex", secretId: stored.id },
    },
    secret: {
      findFirst: async () => row,
      update: async ({ data }: { data: { ciphertext: string } }) => {
        if (row) row = { ...row, ciphertext: data.ciphertext };
      },
    },
  } as unknown as PrismaClient;
  const access = () => codexHarness.models.access({ prisma, secretStore }, scope);
  const saved = () => row && parseModelSecret(secretStore.load(row.ciphertext, row.id));
  return { access, saved };
}

function refreshWith(refresh: () => Promise<unknown>) {
  const oauth = loadProviderOAuth("openai-codex");
  if (!oauth) throw new Error("Missing ChatGPT sign-in");
  const spy = vi.spyOn(oauth, "refresh").mockImplementation(refresh as typeof oauth.refresh);
  onTestFinished(() => spy.mockRestore());
}

it("asks for ChatGPT when the member has no connection", async () => {
  await expect((await member(null)).access()).resolves.toEqual({ error: CODEX_SIGN_IN_REQUIRED });
});

it("hands Codex the member's current ChatGPT token", async () => {
  const chatgpt = await member({ access: "test-access", expires: Date.now() + 3_600_000 });
  await expect(chatgpt.access()).resolves.toEqual({ apiKey: "test-access" });
});

it("refreshes an expired token and keeps the rotated one", async () => {
  refreshWith(async () => ({
    type: "oauth",
    access: "test-rotated",
    refresh: "test-refresh-2",
    expires: Date.now() + 3_600_000,
  }));
  const chatgpt = await member({ access: "test-expired", expires: 0 });
  await expect(chatgpt.access()).resolves.toEqual({ apiKey: "test-rotated" });
  expect(chatgpt.saved()).toMatchObject({ kind: "oauth", credential: { access: "test-rotated" } });
});

it("asks for ChatGPT again when the refresh fails", async () => {
  refreshWith(async () => {
    throw new Error("invalid_grant");
  });
  const chatgpt = await member({ access: "test-expired", expires: 0 });
  await expect(chatgpt.access()).resolves.toEqual({ error: CODEX_SIGN_IN_REQUIRED });
});
