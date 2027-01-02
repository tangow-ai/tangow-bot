import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { findLiveVoice } from "./voice.js";

const chatgpt = { provider: "openai", subscription: "openai-codex", voiceId: "cove" };
const gemini = { provider: "gemini", voiceId: "Fola" };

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
  const voiceOf = (person: Partial<Actor>) =>
    createRouterClient(router, { context: { actor: { ...actor, ...person } } }).voice;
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
    prisma,
    voice,
    connect,
    signIn,
    failSignIn: () =>
      prisma.userModelCredential.updateMany({
        where: { userId },
        data: { authFailedAt: new Date() },
      }),
    live: () => findLiveVoice(deps, actor),
    voiceInAnotherSpace: async () => {
      const anotherSpaceId = await owner.seedSpace();
      await owner.seedMembership(anotherSpaceId);
      return voiceOf({ spaceId: anotherSpaceId });
    },
    strangerVoice: async () => {
      const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
      const { userId } = stranger;
      const member = { organizationId, userId, role: "member", createdAt: new Date() };
      await prisma.member.create({ data: { ...member, id: "member" } });
      await prisma.spaceMember.create({ data: { ...member, id: "space-member", spaceId } });
      return voiceOf({ userId: stranger.userId });
    },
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
    liveVoiceId: "Fola",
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
  expect(await live()).toEqual(gemini);
  await connect("scripted");
  expect(await live()).toMatchObject({ provider: "scripted" });
});

it("offers live voice but no dictation or read-aloud with only a key without synthesis", async () => {
  const { voice, connect } = await setup();
  await connect("gemini");
  expect(await voice.status()).toMatchObject({ configured: false, transcribe: false, live: true });
});

it("lists and picks the voices of a key connected in another space", async () => {
  const { connect, voiceInAnotherSpace } = await setup();
  await connect("scripted");
  const voice = await voiceInAnotherSpace();
  expect(await voice.status()).toMatchObject({ configured: false });
  expect(await voice.voices({})).toEqual([]);
  expect(await voice.voices({ provider: "elevenlabs" })).toEqual([]);
  const [listed] = await voice.voices({ provider: "scripted" });
  const voiceId = listed!.id;
  const picked = { provider: "scripted", voiceId };
  expect(await voice.setVoice(picked)).toMatchObject({ ...picked, ready: true });
  expect(await voice.voices({})).toEqual([listed]);
});

it("never lists or picks a voice with someone else's key", async () => {
  const { voice, connect, voiceInAnotherSpace, strangerVoice } = await setup();
  const theirs = await strangerVoice();
  const connectTheirs = () => theirs.connect({ provider: "scripted", apiKey: "their-key" });
  await connectTheirs();
  const voices = await theirs.voices({ provider: "scripted" });
  expect(voices).toHaveLength(1);
  expect(await voice.voices({ provider: "scripted" })).toEqual([]);
  await expect(
    voice.setVoice({ provider: "scripted", voiceId: voices[0]!.id }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });

  await connect("scripted");
  await connectTheirs();
  expect(await voice.voices({})).toEqual(voices);
  expect(await voice.voices({ provider: "scripted" })).toEqual(voices);
  const elsewhere = await voiceInAnotherSpace();
  expect(await elsewhere.voices({ provider: "scripted" })).toEqual(voices);
});

it("never opens a stored secret that belongs to someone else", async () => {
  const { prisma, voice, connect, strangerVoice } = await setup();
  const scripted = { provider: "scripted" };
  const theirs = await strangerVoice();
  await theirs.connect({ ...scripted, apiKey: "their-key" });
  const { id: secretId } = await prisma.secret.findFirstOrThrow();
  await connect("scripted");
  expect(await voice.voices(scripted)).toHaveLength(1);
  await prisma.userVoiceCredential.updateMany({ where: scripted, data: { secretId } });
  expect(await voice.voices(scripted)).toEqual([]);
  expect(await theirs.voices(scripted)).toHaveLength(1);
});

it.each([
  ["the subscription alone", true, null, chatgpt],
  ["the key alone", false, "gemini", gemini],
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
  const { voice, connect, signIn, live, voiceInAnotherSpace, strangerVoice } = await setup();
  await signIn();
  await connect("gemini");
  expect(await voice.setLive({ provider: "gemini" })).toMatchObject({
    live: true,
    liveProvider: "gemini",
    relay: true,
  });
  expect(await live()).toEqual(gemini);
  expect(await (await voiceInAnotherSpace()).status()).toMatchObject({
    liveProvider: "gemini",
    relay: true,
  });
  expect(await (await strangerVoice()).status()).toMatchObject({ liveProvider: "scripted-relay" });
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
  expect(await live()).toEqual(gemini);
  await signIn();
  await voice.disconnect({ provider: "gemini" });
  expect(await live()).toEqual(chatgpt);
  await connect("gemini");
  expect(await live()).toEqual(gemini);
});

it("opens the voice the person chose, and another service on its own first voice", async () => {
  const { voice, connect, signIn, live, voiceInAnotherSpace } = await setup();
  await signIn();
  await connect("gemini");
  expect(await voice.status()).toMatchObject({ liveProvider: "openai", liveVoiceId: "cove" });
  const chosen = { provider: "openai", voiceId: "ember" };
  expect(await voice.setLive(chosen)).toMatchObject({ liveVoiceId: "ember" });
  expect(await live()).toEqual({ ...chatgpt, voiceId: "ember" });
  expect(await (await voiceInAnotherSpace()).status()).toMatchObject({ liveVoiceId: "ember" });

  expect(await voice.setLive({ provider: "gemini" })).toMatchObject({ liveVoiceId: "Fola" });
  expect(await live()).toEqual(gemini);
  expect(await voice.setLive({ provider: "openai" })).toMatchObject({ liveVoiceId: "ember" });
});

it("refuses a voice of another service, and keeps the choice before it", async () => {
  const { voice, connect, signIn } = await setup();
  await signIn();
  await connect("gemini");
  await voice.setLive({ provider: "openai", voiceId: "ember" });
  await expect(voice.setLive({ provider: "gemini", voiceId: "ember" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect(await voice.status()).toMatchObject({ liveProvider: "openai", liveVoiceId: "ember" });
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
  expect(live.get("openai")).toMatchObject({
    name: "ChatGPT",
    company: "OpenAI",
    recommended: true,
    subscription: "openai-codex",
  });
  expect(live.get("gemini")).toEqual({
    name: "Google Gemini",
    company: "Google",
    voices: [{ id: "Fola", label: "Fola" }],
  });
  expect(live.get("cartesia")).toBeUndefined();
});
