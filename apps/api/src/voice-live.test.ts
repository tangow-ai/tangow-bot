import { isDeepStrictEqual } from "node:util";
import type { AdapterContext, LiveVoiceEvent } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import { ScriptedVoiceProvider } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import {
  LIVE_VOICE_HEARTBEAT_MS,
  LIVE_VOICE_MAX_DURATION_MS,
  LIVE_VOICE_SIGNAL_TIMEOUT_MS,
} from "@tangow/core";
import { IsolationError, sharedBotThread } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { afterAll, afterEach, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import { createLiveVoiceSessions } from "./voice-live.js";

let db: PgliteDatabase;
let actor: Actor;
let botId: string;
const sdpOffer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const heartbeat = { type: "heartbeat" };
const voice = { provider: "scripted", voiceId: "fixture-voice" };

beforeAll(async () => {
  db = await openPgliteDatabase();
  const owner = workerFixture(db.prisma);
  await owner.seedOwner();
  const spaceId = await owner.seedSpace();
  await owner.seedMembership(spaceId);
  actor = { userId: owner.userId, spaceId, email: "owner@example.test", isDeploymentOwner: false };
  botId = (await owner.seedBot(spaceId, null)).id;
}, 60_000);

afterAll(() => db.close());
afterEach(() => vi.useRealTimers());

function fakeClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

function quiet(isWorking = () => false) {
  return () => ({ isWorking, accept: async () => {} });
}

function fixture(database?: typeof db.prisma) {
  const marks: (Date | null)[] = [];
  // The write stays in memory: on a fake clock the database pool's own timers would run with it.
  const thread = {
    updateMany: async ({ data }: { data: { liveVoiceUntil: Date | null } }) =>
      marks.push(data.liveVoiceUntil),
  };
  const prisma =
    database ??
    new Proxy(db.prisma, {
      get: (target, key) => (key === "thread" ? thread : Reflect.get(target, key)),
    });
  let push: (event: LiveVoiceEvent) => void;
  const provider = new ScriptedVoiceProvider((emit) => {
    push = emit;
  });
  const open = vi.fn(async (input: { sdpOffer: string }, context: AdapterContext) => {
    const session = await provider.openLiveSession(
      {
        credential: { kind: "subscription", token: "fixture" },
        sdpOffer: input.sdpOffer,
        instructions: "",
        voiceId: "fixture-voice",
      },
      context,
    );
    vi.spyOn(session, "close");
    return session;
  });
  const sessions = createLiveVoiceSessions(prisma, open);
  const controller = new AbortController();
  const start = async (isWorking = () => false) =>
    (
      await sessions.start(actor, { botId, sdpOffer }, controller.signal, quiet(isWorking), voice)
    ).getReader();
  return { sessions, start, controller, open, marks, push: (event: LiveVoiceEvent) => push(event) };
}

it("refuses missing, non-audio and mixed media before opening", async () => {
  const { sessions, controller, open } = fixture();
  for (const input of [
    { botId, sdpOffer: "v=0" },
    { botId, sdpOffer: "m=video 9 RTP/AVP 96" },
    { botId, sdpOffer: `${sdpOffer}m=application 9 UDP/DTLS/SCTP webrtc-datachannel` },
  ])
    await expect(sessions.start(actor, input, controller.signal, quiet(), voice)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});

it("refuses a shared bot for both its owner and a second account", async () => {
  const member = workerFixture(db.prisma);
  await member.seedOwner();
  const { spaceId } = actor;
  const { organizationId } = await db.prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
  const membership = {
    userId: member.userId,
    organizationId,
    createdAt: new Date(),
    role: "member",
  };
  await db.prisma.member.create({ data: { ...membership, id: "member" } });
  await db.prisma.spaceMember.create({ data: { ...membership, id: "membership", spaceId } });
  const shared = await member.seedBot(actor.spaceId, null, actor.userId);
  await db.prisma.bot.update({ where: { id: shared.id }, data: { visibility: "space" } });
  const { sessions, controller, open } = fixture();
  expect(
    await sharedBotThread(db.prisma, { ...actor, userId: member.userId }, shared.id),
  ).not.toBeNull();
  for (const userId of [actor.userId, member.userId]) {
    await expect(
      sessions.start(
        { ...actor, userId },
        { botId: shared.id, sdpOffer },
        controller.signal,
        quiet(),
        voice,
      ),
    ).rejects.toThrow(IsolationError);
  }
  expect(open).not.toHaveBeenCalled();
});

it.each(["other owner", "other space", "archived", "no thread"])(
  "refuses a private bot with %s",
  async (kind) => {
    const other = workerFixture(db.prisma);
    await other.seedOwner();
    const space = kind === "other space" ? await other.seedSpace() : actor.spaceId;
    const bot = await other.seedBot(
      space,
      null,
      kind === "other owner" ? other.userId : actor.userId,
    );
    if (kind === "archived")
      await db.prisma.bot.update({ where: { id: bot.id }, data: { archivedAt: new Date() } });
    if (kind === "no thread") await db.prisma.thread.delete({ where: { id: bot.threadId } });
    const { sessions, controller, open } = fixture();
    await expect(
      sessions.start(actor, { botId: bot.id, sdpOffer }, controller.signal, quiet(), voice),
    ).rejects.toThrow(IsolationError);
    expect(open).not.toHaveBeenCalled();
  },
);

it("checks for work starting between the last heartbeat and idle expiry", async () => {
  const { start, open } = fixture();
  fakeClock();
  let working = false;
  const reader = await start(() => working);
  await reader.read();
  await vi.advanceTimersByTimeAsync(111_000);
  working = true;
  await vi.advanceTimersByTimeAsync(9_000);
  expect((await open.mock.results[0].value).close).not.toHaveBeenCalled();
  await reader.cancel();
});

it("aborts an unanswered open after the signal timeout", async () => {
  const { start, open } = fixture();
  fakeClock();
  open.mockImplementationOnce(() => new Promise(() => {}));
  const reader = await start();
  await vi.advanceTimersByTimeAsync(29_999);
  expect(open.mock.calls[0][1].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(open.mock.calls[0][1].signal.aborted).toBe(true);
  expect((await reader.read()).value).toEqual({
    type: "ended",
    reason: "failure",
    cause: "unavailable",
  });
});

it("rejects new sessions during shutdown", async () => {
  const { sessions, start, open } = fixture();
  const shutdown = sessions.shutdown();
  await expect(start()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  expect(open).not.toHaveBeenCalled();
  await shutdown;
});

it.each([
  { run: false, event: null, endMinute: 2 },
  { run: true, event: null, endMinute: 8 },
  { run: true, event: "speech", endMinute: 9 },
  { run: false, event: "turn", endMinute: 3 },
])(
  "ends at minute $endMinute after two idle minutes (run=$run, event=$event)",
  async ({ run, event, endMinute }) => {
    const { start, push, open } = fixture();
    fakeClock();
    let working = false;
    const reader = await start(() => working);
    expect((await reader.read()).value).toEqual({ type: "ready", sdpAnswer: "scripted-answer" });
    const { close } = await open.mock.results[0].value;
    const minute = 60_000;
    if (run) {
      await vi.advanceTimersByTimeAsync(minute);
      working = true;
      await vi.advanceTimersByTimeAsync(5 * minute);
      working = false;
    }
    if (event) {
      await vi.advanceTimersByTimeAsync(minute);
      push(event === "speech" ? { type: "speech" } : { type: "turn", role: "voice", text: "Done" });
    }
    await vi.advanceTimersByTimeAsync(2 * minute - 1);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(close).toHaveBeenCalledOnce();
    const seen: unknown[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read())
      seen.push(next.value);
    const beats = Math.ceil((endMinute * minute) / LIVE_VOICE_HEARTBEAT_MS) - 1;
    expect(seen.filter((each) => !isDeepStrictEqual(each, { type: "heard" }))).toEqual([
      ...Array(beats).fill(heartbeat),
      { type: "ended", reason: "idle" },
    ]);
    expect(seen).toHaveLength(beats + (event === "speech" ? 2 : 1));
  },
);

it("ends at two idle minutes even while the voice speaks", async () => {
  const { start, push } = fixture();
  fakeClock();
  const reader = await start();
  await reader.read();
  await vi.advanceTimersByTimeAsync(60_000);
  push({ type: "saying", text: "Three items" });
  await vi.advanceTimersByTimeAsync(60_000);
  const seen: unknown[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read())
    seen.push(next.value);
  expect(seen.at(-1)).toEqual({ type: "ended", reason: "idle" });
});

it("keeps a working run alive only until the hard cap", async () => {
  const { start } = fixture();
  fakeClock();
  const reader = await start(() => true);
  await reader.read();
  await vi.advanceTimersByTimeAsync(LIVE_VOICE_MAX_DURATION_MS);
  for (
    let t = LIVE_VOICE_HEARTBEAT_MS;
    t < LIVE_VOICE_MAX_DURATION_MS;
    t += LIVE_VOICE_HEARTBEAT_MS
  )
    expect((await reader.read()).value).toEqual(heartbeat);
  expect((await reader.read()).value).toEqual({ type: "ended", reason: "limit" });
});

it("reserves the slot before open and closes a late result without displacing its replacement", async () => {
  const { start, open, sessions } = fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const realOpen = open.getMockImplementation()!;
  open.mockImplementationOnce(async (...args) => {
    await gate;
    return realOpen(...args);
  });
  const first = await start();
  const second = await start();
  expect((await first.read()).value).toEqual({ type: "ended", reason: "replaced" });
  expect(open.mock.calls[0][1].signal.aborted).toBe(true);
  release();
  const late = await open.mock.results[0].value;
  expect(late.close).toHaveBeenCalledOnce();
  expect((await second.read()).value.type).toBe("ready");
  await sessions.shutdown();
  expect((await second.read()).value).toEqual({ type: "ended", reason: "failure" });
  expect((await open.mock.results[1].value).close).toHaveBeenCalledOnce();
});

it.each(["abort", "cancel", "shutdown", "provider", "replace"])(
  "closes a waiting provider on %s",
  async (action) => {
    fakeClock();
    const { start, controller, sessions, open, push } = fixture();
    const reader = await start();
    await reader.read();
    if (action === "abort") controller.abort();
    if (action === "cancel") await reader.cancel();
    if (action === "shutdown") await sessions.shutdown();
    if (action === "provider") push({ type: "ended", reason: "unavailable" });
    if (action === "replace") await (await start()).cancel();
    if (action !== "cancel" && action !== "abort") {
      expect((await reader.read()).value).toEqual({
        type: "ended",
        reason: action === "replace" ? "replaced" : "failure",
      });
    }
    expect((await reader.read()).done).toBe(true);
    expect((await open.mock.results[0].value).close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

function captureLogs() {
  const previous = getLogger();
  const sink = createTestSink();
  installLogger(createLogger({ service: "api", sinks: [sink] }));
  onTestFinished(() => installLogger(previous));
  return sink;
}

it.each([
  ["a key it does not accept", new LiveVoiceError(401), 401, "refused"],
  ["an account it keeps out", new LiveVoiceError(403), 403, "refused"],
  ["an allowance used up", new LiveVoiceError(429), 429, "quota"],
  ["a provider that breaks", new LiveVoiceError(503), 503, "unavailable"],
  ["a provider out of reach", new LiveVoiceError(), undefined, "unavailable"],
  ["another error, without its words", new Error("private detail"), undefined, "unavailable"],
])("tells the app and the log why a session cannot open: %s", async (_, error, status, cause) => {
  const logs = captureLogs();
  const { start, open } = fixture();
  open.mockRejectedValueOnce(error);
  const reader = await start();
  expect((await reader.read()).value).toEqual({ type: "ended", reason: "failure", cause });
  expect(logs.events).toEqual([
    expect.objectContaining({ level: "warn", message: "live voice could not open" }),
  ]);
  expect(logs.events[0]).toMatchObject({ cause, ...(status && { status }) });
  expect(JSON.stringify(logs.events)).not.toContain("private detail");
});

it("logs an opening that times out, but not one the person leaves", async () => {
  fakeClock();
  const logs = captureLogs();
  const { start, controller, open } = fixture();
  open.mockImplementation(
    (_, { signal }) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );
  await start();
  await vi.advanceTimersByTimeAsync(LIVE_VOICE_SIGNAL_TIMEOUT_MS);
  expect(logs.events).toHaveLength(1);
  await start();
  controller.abort();
  await vi.advanceTimersByTimeAsync(LIVE_VOICE_SIGNAL_TIMEOUT_MS);
  expect(logs.events).toHaveLength(1);
});

it("saves the live date on the thread, and clears it when the voice ends", async () => {
  const saved = async (id = botId) =>
    (await db.prisma.thread.findUniqueOrThrow({ where: { botId: id } })).liveVoiceUntil;
  const other = await workerFixture(db.prisma).seedBot(actor.spaceId, null, actor.userId);
  await db.prisma.thread.update({
    where: { botId: other.id },
    data: { liveVoiceUntil: new Date(0) },
  });
  const { start, sessions } = fixture(db.prisma);
  const reader = await start();
  await reader.read();
  await vi.waitFor(async () => expect((await saved())?.getTime()).toBeGreaterThan(Date.now()));
  expect(await saved(other.id)).toEqual(new Date(0));
  await sessions.shutdown();
  expect(await saved()).toBeNull();
  expect(await saved(other.id)).toEqual(new Date(0));
});

it("renews the live date at each heartbeat", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: 0 });
  const { start, marks } = fixture();
  const reader = await start();
  await reader.read();
  vi.setSystemTime(60_000);
  await vi.advanceTimersByTimeAsync(LIVE_VOICE_HEARTBEAT_MS);
  expect(marks.map((mark) => mark?.getTime())).toEqual([
    LIVE_VOICE_SIGNAL_TIMEOUT_MS,
    60_000 + LIVE_VOICE_HEARTBEAT_MS + LIVE_VOICE_SIGNAL_TIMEOUT_MS,
  ]);
  await reader.cancel();
});

it.each(["abort", "cancel", "provider"])("clears the live date on %s", async (action) => {
  const { start, controller, marks, push } = fixture();
  const reader = await start();
  await reader.read();
  if (action === "abort") controller.abort();
  if (action === "cancel") await reader.cancel();
  if (action === "provider") push({ type: "ended", reason: "unavailable" });
  await vi.waitFor(() => expect(marks.at(-1)).toBeNull());
});

it("never marks the thread live when the voice cannot open", async () => {
  const { start, open, marks } = fixture();
  open.mockRejectedValueOnce(new LiveVoiceError(503));
  await (await start()).read();
  expect(marks.filter(Boolean)).toEqual([]);
});
