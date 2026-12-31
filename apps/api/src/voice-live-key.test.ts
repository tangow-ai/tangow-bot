import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore } from "@tangow/adapters";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { findLiveVoice } from "./voice.js";

async function setup() {
  vi.stubEnv("AGENT_RUNTIME", "scripted");
  vi.stubGlobal("fetch", async () => Response.json({ models: [{ name: "models/gemini-live-1" }] }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const owner = workerFixture(prisma);
  await owner.seedOwner();
  const spaceId = await owner.seedSpace();
  await owner.seedMembership(spaceId);
  const { userId } = owner;
  const stranger = workerFixture(prisma);
  await stranger.seedOwner();
  await prisma.userVoiceCredential.create({
    data: { userId: stranger.userId, provider: "gemini", secretId: "someone-else" },
  });
  const actor = { spaceId, userId, email: "owner@example.test", isDeploymentOwner: false };
  const secrets = new EncryptedSecretStore("test-only-encryption-key");
  const deps = { prisma, secrets, env: { agentRuntime: "scripted" } } as RouterDeps;
  const { voice } = createRouterClient(createRouter(deps), { context: { actor } });
  const connect = (provider: string, voiceId?: string) =>
    voice.connect({ provider, apiKey: "fixture-key", voiceId });
  async function signIn() {
    await prisma.secret.create({
      data: { id: "sign-in", userId, spaceId: null, kind: "model", ciphertext: "unreadable" },
    });
    await prisma.userModelCredential.create({
      data: { userId, provider: "openai-codex", label: "", secretId: "sign-in" },
    });
  }
  return { voice, connect, signIn, live: () => findLiveVoice(deps, actor) };
}

it("keeps dictation and read-aloud on their provider when a key without synthesis is saved", async () => {
  const { voice, connect, live } = await setup();
  await connect("scripted");
  const before = await voice.status();
  expect(before).toMatchObject({ provider: "scripted", ready: true, transcribe: true });
  for (const voiceId of [undefined, "any"]) {
    expect(await connect("gemini", voiceId)).toMatchObject({ isDefault: false, voiceId: "" });
    expect(await voice.status()).toEqual({ ...before, relay: true });
  }
  await expect(voice.setVoice({ provider: "gemini", voiceId: "any" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect(await voice.status()).toEqual({ ...before, relay: true });
  expect(await voice.voices({ provider: "gemini" })).toEqual([]);
  expect(await live()).toEqual({ provider: "gemini" });
  await connect("scripted");
  expect(await live()).toEqual({ provider: "scripted" });
});

it("offers live voice but no dictation or read-aloud with only a key without synthesis", async () => {
  const { voice, connect } = await setup();
  await connect("gemini");
  expect(await voice.status()).toMatchObject({ configured: false, transcribe: false, live: true });
});

const chatgpt = { provider: "openai", subscription: "openai-codex" };

it.each([
  ["the subscription alone", true, null, chatgpt],
  ["the key alone", false, "gemini", { provider: "gemini" }],
  ["the subscription before the key", true, "gemini", chatgpt],
  ["nothing with only someone else's key", false, null, null],
  ["nothing with a key that only speaks", false, "openai", null],
])("serves live voice through %s", async (_, subscription, key, expected) => {
  const { connect, signIn, live } = await setup();
  if (subscription) await signIn();
  if (key) await connect(key);
  expect(await live()).toEqual(expected);
});
