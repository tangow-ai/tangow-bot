import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore } from "@tangow/adapters";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { findLiveVoice } from "./voice.js";

vi.mock("@tangow/adapters", async (original) => {
  const actual = await original<typeof import("@tangow/adapters")>();
  const entry = {
    id: "live-only",
    name: "Live only",
    description: "",
    transcribe: false,
    synthesize: false,
    live: { key: true },
  };
  const provider = { verify: async () => ({ ok: true }) };
  return {
    ...actual,
    listVoiceCatalog: () => [...actual.listVoiceCatalog(), entry],
    voiceCatalogEntry: (id: string) => (id === entry.id ? entry : actual.voiceCatalogEntry(id)),
    isVoiceProviderId: (id: string) => id === entry.id || actual.isVoiceProviderId(id),
    createVoiceProvider: (id: string) =>
      id === entry.id ? provider : actual.createVoiceProvider(id),
  };
});

async function setup() {
  vi.stubEnv("AGENT_RUNTIME", "scripted");
  onTestFinished(() => void vi.unstubAllEnvs());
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
    data: { userId: stranger.userId, provider: "live-only", secretId: "someone-else" },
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
    expect(await connect("live-only", voiceId)).toMatchObject({ isDefault: false, voiceId: "" });
    expect(await voice.status()).toEqual(before);
  }
  await expect(voice.setVoice({ provider: "live-only", voiceId: "any" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect(await voice.status()).toEqual(before);
  expect(await voice.voices({ provider: "live-only" })).toEqual([]);
  expect(await live()).toEqual({ provider: "live-only" });
  await connect("scripted");
  expect(await live()).toEqual({ provider: "scripted" });
});

it("offers live voice but no dictation or read-aloud with only a key without synthesis", async () => {
  const { voice, connect } = await setup();
  await connect("live-only");
  expect(await voice.status()).toMatchObject({ configured: false, transcribe: false, live: true });
});

const chatgpt = { provider: "openai", subscription: "openai-codex" };

it.each([
  ["the subscription alone", true, null, chatgpt],
  ["the key alone", false, "live-only", { provider: "live-only" }],
  ["the subscription before the key", true, "live-only", chatgpt],
  ["nothing with only someone else's key", false, null, null],
  ["nothing with a key that only speaks", false, "openai", null],
])("serves live voice through %s", async (_, subscription, key, expected) => {
  vi.stubGlobal("fetch", async () => Response.json({}));
  onTestFinished(() => void vi.unstubAllGlobals());
  const { connect, signIn, live } = await setup();
  if (subscription) await signIn();
  if (key) await connect(key);
  expect(await live()).toEqual(expected);
});
