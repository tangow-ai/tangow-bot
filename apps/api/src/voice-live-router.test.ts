import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRouterClient } from "@orpc/server";
import type { LiveVoiceEvent } from "@tangow/adapter-kit";
import {
  E2BSandboxEmulator,
  InMemoryJobQueue,
  LocalAgentHomeStore,
  ScriptedVoiceProvider,
} from "@tangow/adapters";
import type { LiveVoiceStreamEvent } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import {
  appendRunFinishedInTransaction,
  appendSessionEntryInTransaction,
  createThreadEvents,
  selectSpaceVoicePreference,
} from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { createLiveVoiceSessions } from "./voice-live.js";

const sdpOffer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const ended = { type: "ended", reason: "failure" };

/** The next event that tells neither whose turn it is nor what the voice reports. */
async function nextOf(stream: AsyncIterator<LiveVoiceStreamEvent>) {
  let next = await stream.next();
  while (!next.done && ["heard", "working", "reports"].includes(next.value.type))
    next = await stream.next();
  return next.value;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup({
  voiceKey = "scripted" as string | null,
  chatgpt = null as "own" | "someone else's" | null,
  hangingClose = false,
  computerState = "running",
} = {}) {
  vi.stubEnv("AGENT_RUNTIME", "scripted");
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const owner = workerFixture(prisma);
  await owner.seedOwner();
  const spaceId = await owner.seedSpace();
  await owner.seedMembership(spaceId);
  const computer = await owner.seedComputer(spaceId);
  await prisma.computer.update({
    where: { id: computer.id },
    data: { state: computerState, providerRef: computer.homeKey },
  });
  const bot = await owner.seedBot(spaceId, computer.id);
  const dataDir = await mkdtemp(path.join(tmpdir(), "tangow-voice-live-"));
  onTestFinished(() => rm(dataDir, { recursive: true, force: true }));
  const sandbox = new E2BSandboxEmulator();
  const provision = vi.spyOn(sandbox, "provision");
  const actor = {
    spaceId,
    userId: owner.userId,
    email: "owner@example.test",
    isDeploymentOwner: false,
  };
  if (chatgpt) {
    const signedIn = chatgpt === "own" ? owner : workerFixture(prisma);
    if (signedIn !== owner) await signedIn.seedOwner();
    const { userId } = signedIn;
    await prisma.secret.create({
      data: { id: "sign-in", userId, spaceId: null, kind: "model", ciphertext: "unreadable" },
    });
    await prisma.userModelCredential.create({
      data: { userId, provider: "openai-codex", label: "", secretId: "sign-in" },
    });
  }
  if (voiceKey) {
    const userId = owner.userId;
    const secret = await prisma.secret.create({
      data: { id: "voice-secret", userId, spaceId: null, kind: "voice", ciphertext: "fixture" },
    });
    const credential = await prisma.userVoiceCredential.create({
      data: { userId, provider: voiceKey, secretId: secret.id },
    });
    await selectSpaceVoicePreference(prisma, actor, credential.id, "alloy-test");
  }
  const jobs = new InMemoryJobQueue();
  onTestFinished(() => jobs.close());

  let push!: (event: LiveVoiceEvent) => void;
  const answer = vi.fn();
  const close = vi.fn();
  const provider = new ScriptedVoiceProvider((emit) => {
    push = emit;
  }, answer);
  const opened = vi.spyOn(provider, "openLiveSession");
  const liveVoice = createLiveVoiceSessions(prisma, async (input, context) => {
    const session = await provider.openLiveSession(
      {
        credential: { kind: "api-key", token: "fixture" },
        instructions: "",
        voiceId: input.voice.voiceId,
        sdpOffer: input.sdpOffer,
      },
      context,
    );
    return {
      ...session,
      async close() {
        close();
        await session.close();
        if (hangingClose) await new Promise<void>(() => {});
      },
    };
  });
  const router = createRouter({
    prisma,
    jobs,
    events: createThreadEvents(prisma, undefined, { catchUpMs: 10 }),
    env: { agentRuntime: "scripted" },
    liveVoice,
    sandbox,
    home: new LocalAgentHomeStore(dataDir),
    dataDir,
  } as RouterDeps);
  const controller = new AbortController();
  onTestFinished(() => controller.abort());
  const client = createRouterClient(router, { context: { actor, signal: controller.signal } });
  async function open() {
    const stream = await client.voice.live({ botId: bot.id, sdpOffer });
    expect(await stream.next()).toEqual({
      done: false,
      value: { type: "ready", sdpAnswer: "scripted-answer" },
    });
    return stream;
  }
  function say(text: string) {
    push({ type: "speech" });
    push({ type: "request", id: "request", turnId: "turn", text });
  }
  function heard(text: string) {
    push({ type: "speech" });
    push({ type: "turn", role: "person", turnId: "turn", text });
  }
  return {
    prisma,
    bot,
    client,
    open,
    opened,
    say,
    heard,
    answer,
    close,
    controller,
    liveVoice,
    jobs,
    sandbox,
    provision,
  };
}

async function reply(prisma: PrismaClient, botId: string) {
  const run = await vi.waitFor(() => prisma.run.findFirstOrThrow({ where: { botId } }));
  await prisma.$transaction(async (tx) => {
    await appendSessionEntryInTransaction(tx, {
      type: "assistant.text",
      botId,
      runId: run.id,
      sessionId: SessionId.parse(run.sessionId),
      payload: { blocks: [{ kind: "text", text: "All done." }] },
    });
    await tx.run.update({ where: { id: run.id }, data: { status: "completed" } });
    await appendRunFinishedInTransaction(tx, run.id, { status: "completed" });
  });
}

it("sends a spoken request to the bot and speaks its reply", async () => {
  const { prisma, client, open, say, answer, bot } = await setup();
  expect(await client.voice.status()).toMatchObject({ live: true });
  await open();
  say("Check my list");
  await reply(prisma, bot.id);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith("request", "All done."));
});

it.each(["remove", "archive"] as const)(
  "ends the session on %s, even with a request pending",
  async (action) => {
    const { prisma, client, open, say, close, bot } = await setup();
    const stream = await open();
    say("Check my list");
    await vi.waitFor(async () => expect(await prisma.run.count()).toBe(1));
    if (action === "remove") await client.bots.remove({ botId: bot.id, deleteMemories: true });
    else await client.bots.archive({ botId: bot.id });
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(await nextOf(stream)).toEqual(ended);
  },
);

it("keeps the session open when another bot is removed", async () => {
  const { prisma, open, say, answer, bot, liveVoice } = await setup();
  await open();
  liveVoice.endForBot("another-bot");
  say("Check my list");
  await reply(prisma, bot.id);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith("request", "All done."));
});

it("closes the provider when the app disconnects", async () => {
  const { open, controller, close } = await setup();
  const stream = await open();
  controller.abort();
  expect(await stream.next()).toMatchObject({ done: true });
  expect(close).toHaveBeenCalled();
});

it.each([
  ["no voice is connected", { voiceKey: null }, "scripted"],
  [
    "only someone else signed in to ChatGPT",
    { voiceKey: null, chatgpt: "someone else's" as const },
    "scripted",
  ],
  ["the voice key's provider has no live voice", { voiceKey: "openai" }, "scripted"],
  ["the scripted provider is off", {}, "pi"],
])("offers and opens nothing when %s", async (_, options, runtime) => {
  const { client, bot, opened } = await setup(options);
  vi.stubEnv("AGENT_RUNTIME", runtime);
  const status = await client.voice.status();
  expect(status).toMatchObject({ live: false });
  expect(status.liveConnections).toEqual({});
  await expect(client.voice.live({ botId: bot.id, sdpOffer })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  expect(opened).not.toHaveBeenCalled();
});

it.each([
  ["no voice key", null, false],
  ["a voice key that has no live voice", "elevenlabs", true],
])(
  "offers live voice through the person's ChatGPT sign-in with %s",
  async (_, voiceKey, configured) => {
    const { client } = await setup({ voiceKey, chatgpt: "own" });
    const status = { configured, live: true };
    expect(await client.voice.status()).toMatchObject(status);
    if (voiceKey)
      expect(await client.voice.setVoice({ voiceId: "picked" })).toMatchObject({
        ...status,
        provider: voiceKey,
        voiceId: "picked",
      });
  },
);

it("refuses a bot that is not the person's", async () => {
  const { prisma, bot, client, opened, provision } = await setup();
  const other = workerFixture(prisma);
  await other.seedOwner();
  const { id: computerId } = await other.seedComputer(bot.spaceId);
  const theirs = await other.seedBot(bot.spaceId, computerId, other.userId);
  await prisma.bot.update({ where: { id: theirs.id }, data: { visibility: "space" } });
  await expect(client.voice.live({ botId: theirs.id, sdpOffer })).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  expect(opened).not.toHaveBeenCalled();
  expect(provision).not.toHaveBeenCalled();
});

it("wakes a sleeping computer behind an open voice, leaving its lease to the bot's runs", async () => {
  const { prisma, open, bot, sandbox, provision } = await setup({ computerState: "suspended" });
  const wake = E2BSandboxEmulator.prototype.provision.bind(sandbox);
  let release!: () => void;
  const asleep = new Promise<void>((resolve) => {
    release = resolve;
  });
  provision.mockImplementationOnce((...args) => asleep.then(() => wake(...args)));
  await open();
  await vi.waitFor(() => expect(provision).toHaveBeenCalledOnce());
  expect(await prisma.computerExecutionLease.count()).toBe(0);
  release();
  await vi.waitFor(async () =>
    expect(
      await prisma.computer.findUniqueOrThrow({ where: { id: bot.computerId! } }),
    ).toMatchObject({ state: "running" }),
  );
});

it.each([
  ["already runs, and puts off its sleep", "running", 0, 1],
  ["fails to wake", "suspended", 1, 0],
])("keeps the voice going when the computer %s", async (_, computerState, wakes, sleeps) => {
  const { prisma, open, say, answer, bot, jobs, provision } = await setup({ computerState });
  const enqueue = vi.spyOn(jobs, "enqueue");
  provision.mockRejectedValue(new Error("The provider is down"));
  await open();
  say("Check my list");
  await reply(prisma, bot.id);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledWith("request", "All done."));
  expect(provision).toHaveBeenCalledTimes(wakes);
  expect(enqueue.mock.calls.filter(([job]) => job.name === "computer.sleep")).toHaveLength(sleeps);
});

it("ends sessions on shutdown even when the provider never closes", async () => {
  const { open, liveVoice } = await setup({ hangingClose: true });
  const stream = await open();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const stopped = liveVoice.shutdown();
  expect(await nextOf(stream)).toEqual(ended);
  await vi.advanceTimersByTimeAsync(2_000);
  await stopped;
});

it("waits for a send in flight before shutdown completes", async () => {
  const { open, say, liveVoice, jobs } = await setup();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const enqueue = vi.spyOn(jobs, "enqueue").mockImplementation(() => held);
  const stream = await open();
  say("Check my list");
  await vi.waitFor(() => expect(enqueue).toHaveBeenCalled());
  let stopped = false;
  const shutdown = liveVoice.shutdown().then(() => {
    stopped = true;
  });
  expect(await nextOf(stream)).toEqual(ended);
  await new Promise((resolve) => setImmediate(resolve));
  expect(stopped).toBe(false);
  release();
  await shutdown;
});

it("writes what the person said last before shutdown completes", async () => {
  const { open, heard, liveVoice, prisma } = await setup();
  await open();
  heard("Goodbye.");
  await new Promise((resolve) => setImmediate(resolve));
  await liveVoice.shutdown();
  expect(await prisma.sessionEntry.findMany({ where: { type: "user.message" } })).toMatchObject([
    { payload: { voice: true, blocks: [{ kind: "text", text: "Goodbye." }] } },
  ]);
});
