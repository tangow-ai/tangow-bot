import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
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
  await prisma.userVoiceCredential.createMany({
    data: ["gemini", "scripted-relay"].map((provider, order) => ({
      userId: stranger.userId,
      provider,
      secretId: "someone-else",
      updatedAt: new Date(order),
    })),
  });
  const actor = { spaceId, userId, email: "owner@example.test", isDeploymentOwner: false };
  const secrets = new EncryptedSecretStore("test-only-encryption-key");
  const deps = { prisma, secrets, env: { agentRuntime: "scripted" } } as RouterDeps;
  const router = createRouter(deps);
  const { voice } = createRouterClient(router, { context: { actor } });
  const status = (person: Partial<Actor>) =>
    createRouterClient(router, { context: { actor: { ...actor, ...person } } }).voice.status();
  const connect = (provider: string, voiceId?: string) =>
    voice.connect({ provider, apiKey: "fixture-key", voiceId });
  async function signIn(authFailedAt?: Date) {
    await prisma.secret.create({
      data: { id: "sign-in", userId, spaceId: null, kind: "model", ciphertext: "unreadable" },
    });
    await prisma.userModelCredential.create({
      data: { userId, provider: "openai-codex", label: "", secretId: "sign-in", authFailedAt },
    });
  }
  return {
    voice,
    connect,
    signIn,
    failSignIn: () =>
      prisma.userModelCredential.updateMany({
        where: { userId },
        data: { authFailedAt: new Date() },
      }),
    live: () => findLiveVoice(deps, actor),
    statusInAnotherSpace: async () => {
      const anotherSpaceId = await owner.seedSpace();
      await owner.seedMembership(anotherSpaceId);
      return status({ spaceId: anotherSpaceId });
    },
    strangerStatus: () => status({ userId: stranger.userId }),
  };
}

it("keeps dictation and read-aloud on their provider when a key without synthesis is saved", async () => {
  const { voice, connect, live } = await setup();
  await connect("scripted");
  const before = await voice.status();
  expect(before).toMatchObject({ provider: "scripted", ready: true, transcribe: true });
  const withGemini = {
    ...before,
    liveProvider: "gemini",
    liveConnections: { scripted: "connected", gemini: "connected" },
    relay: true,
  };
  for (const voiceId of [undefined, "any"]) {
    expect(await connect("gemini", voiceId)).toMatchObject({ isDefault: false, voiceId: "" });
    expect(await voice.status()).toEqual(withGemini);
  }
  await expect(voice.setVoice({ provider: "gemini", voiceId: "any" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect(await voice.status()).toEqual(withGemini);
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

it("lets the person choose between their sign-in and their key, in every space", async () => {
  const { voice, connect, signIn, live, statusInAnotherSpace, strangerStatus } = await setup();
  await signIn();
  await connect("gemini");
  expect(await voice.setLive({ provider: "gemini" })).toMatchObject({
    live: true,
    liveProvider: "gemini",
    relay: true,
  });
  expect(await live()).toEqual({ provider: "gemini" });
  expect(await statusInAnotherSpace()).toMatchObject({ liveProvider: "gemini", relay: true });
  expect(await strangerStatus()).toMatchObject({ liveProvider: "scripted-relay" });
  const chosen = await voice.setLive({ provider: "openai" });
  expect(chosen).toMatchObject({ live: true, liveProvider: "openai" });
  expect(chosen.relay).toBeUndefined();
  expect(await live()).toEqual(chatgpt);
});

it("keeps the chosen key when a newer one is saved, and leaves it only while it is disconnected", async () => {
  const { voice, connect, signIn, live } = await setup();
  await connect("gemini");
  await voice.setLive({ provider: "gemini" });
  await connect("scripted");
  expect(await live()).toEqual({ provider: "gemini" });
  await signIn();
  await voice.disconnect({ provider: "gemini" });
  expect(await live()).toEqual(chatgpt);
  await connect("gemini");
  expect(await live()).toEqual({ provider: "gemini" });
});

it("tells a sign-in that no longer works from a connected key, and lets only the key be chosen", async () => {
  const { voice, connect, signIn } = await setup();
  expect((await voice.status()).liveConnections).toEqual({});
  await signIn(new Date());
  await connect("gemini");
  await connect("openai");
  const connections = { openai: "reconnect", gemini: "connected" };
  const before = await voice.status();
  expect(before).toMatchObject({ live: true, liveProvider: "openai" });
  expect(before.liveConnections).toEqual(connections);
  await expect(voice.setLive({ provider: "openai" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  const after = await voice.setLive({ provider: "gemini" });
  expect(after.liveProvider).toBe("gemini");
  expect(after.liveConnections).toEqual(connections);
});

it("keeps a chosen sign-in in effect after it stops working", async () => {
  const { voice, connect, signIn, failSignIn } = await setup();
  await signIn();
  await connect("gemini");
  await voice.setLive({ provider: "openai" });
  await failSignIn();
  const status = await voice.status();
  expect(status.liveProvider).toBe("openai");
  expect(status.liveConnections).toMatchObject({ openai: "reconnect" });
});

it.each([
  ["only someone else has connected", "gemini"],
  ["has a key that only speaks", "openai"],
  ["does not exist", "nobody"],
])("refuses to choose a service that %s", async (_, provider) => {
  const { voice, connect } = await setup();
  await connect("openai");
  await expect(voice.setLive({ provider })).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

it("tells the app what opens each live service, and keeps the relay to the server", async () => {
  const { voice } = await setup();
  const live = new Map((await voice.catalog()).map((entry) => [entry.id, entry.live]));
  expect(live.get("openai")).toEqual({
    name: "ChatGPT",
    recommended: true,
    subscription: "openai-codex",
  });
  expect(live.get("gemini")).toEqual({ name: "Google Gemini" });
  expect(live.get("cartesia")).toBeUndefined();
});
