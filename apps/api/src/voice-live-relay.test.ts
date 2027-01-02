import { createRouterClient } from "@orpc/server";
import { EncryptedSecretStore, InMemoryJobQueue } from "@tangow/adapters";
import type { LiveVoiceStreamEvent } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import {
  appendRunFinishedInTransaction,
  appendSessionEntryInTransaction,
  createThreadEvents,
} from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { openLiveVoice } from "./voice.js";
import { createLiveVoiceSessions } from "./voice-live.js";

const received = vi.hoisted((): string[] => []);

vi.mock("@tangow/adapters", async (original) => {
  const actual = await original<typeof import("@tangow/adapters")>();
  const scripted = new actual.ScriptedVoiceProvider();
  async function* toApp() {
    yield* ["first", "second"];
    await vi.waitUntil(() => received.length === 4);
    throw new Error("The provider broke");
  }
  const scriptedRelay = {
    openLiveSession: async (...args: Parameters<typeof scripted.openLiveSession>) => ({
      ...(await scripted.openLiveSession(...args)),
      relay: { toApp: toApp(), receive: (message: string) => void received.push(message) },
    }),
  };
  return {
    ...actual,
    createVoiceProvider: (id: string) =>
      id === "scripted-relay" ? scriptedRelay : actual.createVoiceProvider(id),
  };
});

const audio = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const channel = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
const start = { event_type: "output.transcript.start", transcript_id: "t1", source: "user" };
const words = {
  event_type: "output.transcript.delta",
  transcript_id: "t1",
  transcription_type: "final",
  text: "Water the ferns",
};
const stop = { event_type: "output.transcript.stop", transcript_id: "t1" };
const call = (call_id: string) => ({ event_type: "function_call", call_id });
const pack = (...events: object[]) => events.map((event) => JSON.stringify(event));

async function setup(provider = "gemini") {
  vi.stubEnv("AGENT_RUNTIME", "scripted");
  vi.stubGlobal("fetch", async () =>
    Response.json({ id: "fixture", auth_token: "fixture", answer_sdp: "fixture-answer" }),
  );
  const previous = getLogger();
  const logs = createTestSink();
  installLogger(createLogger({ service: "api", sinks: [logs] }));
  const database = await openPgliteDatabase();
  const jobs = new InMemoryJobQueue();
  const controller = new AbortController();
  onTestFinished(async () => {
    controller.abort();
    await liveVoice.shutdown();
    await jobs.close();
    await database.close();
    installLogger(previous);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const { prisma } = database;
  const secrets = new EncryptedSecretStore("test-only-encryption-key");
  const liveVoice = createLiveVoiceSessions(prisma, (request, context) =>
    openLiveVoice({ prisma, secrets }, request, context),
  );
  const router = createRouter({
    prisma,
    secrets,
    jobs,
    events: createThreadEvents(prisma, undefined, { catchUpMs: 10 }),
    env: { agentRuntime: "scripted" },
    liveVoice,
  } as RouterDeps);

  async function person() {
    const owner = workerFixture(prisma);
    await owner.seedOwner();
    const spaceId = await owner.seedSpace();
    await owner.seedMembership(spaceId);
    const bot = await owner.seedBot(spaceId, null);
    const { userId } = owner;
    const actor = { spaceId, userId, email: `${userId}@example.test`, isDeploymentOwner: false };
    const context = { operationId: "", traceId: "", signal: controller.signal, ...actor };
    const stored = await secrets.put("fixture-key", context);
    await prisma.secret.create({ data: { ...stored, userId, spaceId: null, kind: "voice" } });
    await prisma.userVoiceCredential.create({ data: { userId, provider, secretId: stored.id } });
    const { voice } = createRouterClient(router, { context: { actor, signal: controller.signal } });
    async function open(sdpOffer = audio + channel) {
      const stream = await voice.live({ botId: bot.id, sdpOffer });
      const ready = (await stream.next()).value as LiveVoiceStreamEvent;
      if (ready.type !== "ready") throw new Error("Live voice did not open");
      return { stream, relayId: ready.relayId! };
    }
    async function signInExpired() {
      const credential = { type: "oauth", access: "old", refresh: "old", expires: 1 };
      const expired = await secrets.put(JSON.stringify(credential), context);
      await prisma.secret.create({ data: { ...expired, userId, spaceId: null, kind: "model" } });
      await prisma.userModelCredential.create({
        data: { userId, provider: "openai-codex", label: "", secretId: expired.id },
      });
    }
    return { bot, voice, open, signInExpired };
  }
  return { prisma, logs, person };
}

it("passes messages both ways in order, whatever they hold, until the provider breaks", async () => {
  const { person } = await setup("scripted-relay");
  const { voice, open } = await person();
  const { stream, relayId } = await open();
  for (const messages of [
    ["b", ""],
    ["a", "not json"],
  ])
    await voice.relay({ relayId, messages });
  expect(received).toEqual(["b", "", "a", "not json"]);
  for (const message of ["first", "second"])
    expect((await stream.next()).value).toEqual({ type: "relay", message });
  expect((await stream.next()).value).toEqual({ type: "ended", reason: "failure" });
});

it("tells the app that a sign-in it can no longer renew is refused", async () => {
  const { prisma, person } = await setup();
  const { bot, voice, signInExpired } = await person();
  await signInExpired();
  const fetched = vi.fn(async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
  vi.stubGlobal("fetch", fetched);
  const stream = await voice.live({ botId: bot.id, sdpOffer: audio });
  expect((await stream.next()).value).toEqual({
    type: "ended",
    reason: "failure",
    cause: "refused",
  });
  expect(fetched).toHaveBeenCalledOnce();
  expect(await prisma.userModelCredential.findFirst()).toMatchObject({
    authFailedAt: expect.any(Date),
  });
});

it("carries a spoken request up to the bot and its answer down to the app, in order", async () => {
  const { prisma, logs, person } = await setup();
  const { bot, voice, open } = await person();
  const { stream, relayId } = await open();
  await voice.relay({ relayId, messages: pack(start, words) });
  await voice.relay({ relayId, messages: pack(stop, call("c1"), call("c2")) });

  const run = await vi.waitFor(() => prisma.run.findFirstOrThrow({ where: { botId: bot.id } }));
  await prisma.$transaction(async (tx) => {
    await appendSessionEntryInTransaction(tx, {
      type: "assistant.text",
      botId: bot.id,
      runId: run.id,
      sessionId: SessionId.parse(run.sessionId),
      payload: { blocks: [{ kind: "text", text: "All done." }] },
    });
    await tx.run.update({ where: { id: run.id }, data: { status: "completed" } });
    await appendRunFinishedInTransaction(tx, run.id, { status: "completed" });
  });
  for (const [call_id, answer] of [
    ["c2", "There is nothing else to pass on."],
    ["c1", "All done."],
  ]) {
    let event = (await stream.next()).value as LiveVoiceStreamEvent;
    while (["heard", "working", "reports"].includes(event.type))
      event = (await stream.next()).value as LiveVoiceStreamEvent;
    if (event.type !== "relay") throw new Error(`Unexpected ${event.type}`);
    expect(JSON.parse(event.message)).toMatchObject({ call_id, result: { answer } });
  }
  expect(JSON.stringify(logs.events)).not.toContain("ferns");
});

it("refuses another person, an old session and a session that ended", async () => {
  const { prisma, person } = await setup();
  const [owner, stranger] = [await person(), await person()];
  const messages = pack(start, words, stop, call("c1"));
  const refused = { code: "NOT_FOUND" };
  const old = await owner.open();
  await expect(stranger.voice.relay({ relayId: old.relayId, messages })).rejects.toMatchObject(
    refused,
  );
  await stranger.open();
  await expect(stranger.voice.relay({ relayId: old.relayId, messages })).rejects.toMatchObject(
    refused,
  );
  const current = await owner.open();
  await expect(owner.voice.relay({ relayId: old.relayId, messages })).rejects.toMatchObject(
    refused,
  );
  await owner.voice.relay({ relayId: current.relayId, messages: pack(start) });
  await current.stream.return?.();
  await expect(owner.voice.relay({ relayId: current.relayId, messages })).rejects.toMatchObject(
    refused,
  );
  expect(await prisma.run.count()).toBe(0);
});

it("ends the session of an app that never reads its answers", async () => {
  const { person } = await setup();
  const { voice, open } = await person();
  const { stream, relayId } = await open();
  const messages = pack(...Array.from({ length: 50 }, (_, i) => call(`c${i}`)));
  await voice.relay({ relayId, messages });
  await voice.relay({ relayId, messages: [] });
  await expect(
    (async () => {
      for (let i = 0; i < 10; i++) await voice.relay({ relayId, messages });
    })(),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  const events: LiveVoiceStreamEvent[] = [];
  for await (const event of stream) events.push(event);
  expect(events.length).toBeLessThan(110);
  expect(events.at(-1)).toEqual({ type: "ended", reason: "failure" });
});

it("takes one data channel, and never video, from an app that relays", async () => {
  const { person } = await setup();
  const { voice, open } = await person();
  expect(await voice.status()).toMatchObject({ live: true, relay: true });
  for (const offer of [
    audio,
    channel,
    audio + channel + channel,
    `${audio}m=video 9 RTP/AVP 96\r\n`,
  ])
    await expect(open(offer)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(open()).resolves.toBeDefined();
});

it("refuses a data channel for a provider that does not relay", async () => {
  const { person } = await setup("scripted");
  const { voice, open } = await person();
  expect((await voice.status()).relay).toBeUndefined();
  await expect(open()).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect((await open(audio)).relayId).toBeUndefined();
});
