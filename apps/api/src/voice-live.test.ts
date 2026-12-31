import type { AdapterContext, LiveVoiceEvent } from "@tangow/adapter-kit";
import { ScriptedVoiceProvider } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import { LIVE_VOICE_HEARTBEAT_MS, LIVE_VOICE_MAX_DURATION_MS } from "@tangow/core";
import { IsolationError, sharedBotThread } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import { createLiveVoiceSessions } from "./voice-live.js";

let db: PgliteDatabase;
let actor: Actor;
let botId: string;
const sdpOffer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const heartbeat = { type: "heartbeat" };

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

function fixture() {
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
      },
      context,
    );
    vi.spyOn(session, "close");
    return session;
  });
  const sessions = createLiveVoiceSessions(db.prisma, open);
  const controller = new AbortController();
  const start = async (isWorking?: () => boolean) =>
    (await sessions.start(actor, { botId, sdpOffer }, controller.signal, isWorking)).getReader();
  return { sessions, start, controller, open, push: (event: LiveVoiceEvent) => push(event) };
}

it("refuses groups, oversized offers, non-audio and mixed media before opening", async () => {
  const { sessions, controller, open } = fixture();
  for (const input of [
    { groupId: "group", sdpOffer },
    { botId, sdpOffer: `${sdpOffer}${"x".repeat(65_536)}` },
    { botId, sdpOffer: "v=0" },
    { botId, sdpOffer: "m=video 9 RTP/AVP 96" },
    { botId, sdpOffer: `${sdpOffer}m=application 9 UDP/DTLS/SCTP webrtc-datachannel` },
  ])
    await expect(sessions.start(actor, input, controller.signal)).rejects.toThrow();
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
      sessions.start({ ...actor, userId }, { botId: shared.id, sdpOffer }, controller.signal),
    ).rejects.toThrow(IsolationError);
  }
  expect(open).not.toHaveBeenCalled();
});

it("sends heartbeats and resets silence on speech but not a voice transcript", async () => {
  const { start, push, open } = fixture();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const reader = await start();
  expect((await reader.read()).value).toEqual({ type: "ready", sdpAnswer: "scripted-answer" });
  await vi.advanceTimersByTimeAsync(LIVE_VOICE_HEARTBEAT_MS);
  expect((await reader.read()).value).toEqual(heartbeat);
  push({ type: "speech" });
  await vi.advanceTimersByTimeAsync(60_000);
  push({ type: "turn", role: "voice", text: "Hello" });
  await vi.advanceTimersByTimeAsync(60_000);
  for (let i = 0; i < 11; i++) expect((await reader.read()).value).toEqual(heartbeat);
  expect((await reader.read()).value).toEqual({ type: "ended", reason: "idle" });
  expect((await reader.read()).done).toBe(true);
  expect((await open.mock.results[0].value).close).toHaveBeenCalledOnce();
});

it.each([
  { run: false, speech: false, endMinute: 2 },
  { run: true, speech: false, endMinute: 8 },
  { run: true, speech: true, endMinute: 9 },
])(
  "ends at minute $endMinute after two idle minutes (run=$run, speech=$speech)",
  async ({ run, speech, endMinute }) => {
    const { start, push, open } = fixture();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let working = false;
    const reader = await start(() => working);
    await reader.read();
    const { close } = await open.mock.results[0].value;
    const minute = 60_000;
    if (run) {
      await vi.advanceTimersByTimeAsync(minute);
      working = true;
      await vi.advanceTimersByTimeAsync(5 * minute);
      working = false;
    }
    if (speech) {
      await vi.advanceTimersByTimeAsync(minute);
      push({ type: "speech" });
    }
    await vi.advanceTimersByTimeAsync(2 * minute - 1);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(close).toHaveBeenCalledOnce();
    for (let t = LIVE_VOICE_HEARTBEAT_MS; t < endMinute * minute; t += LIVE_VOICE_HEARTBEAT_MS)
      expect((await reader.read()).value).toEqual(heartbeat);
    expect((await reader.read()).value).toEqual({ type: "ended", reason: "idle" });
  },
);

it("keeps a working run alive only until the hard cap", async () => {
  const { start } = fixture();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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
    const { start, controller, sessions, open, push } = fixture();
    const reader = await start();
    await reader.read();
    if (action === "abort") controller.abort();
    if (action === "cancel") await reader.cancel();
    if (action === "shutdown") await sessions.shutdown();
    if (action === "provider") push({ type: "ended", reason: "untrusted provider text" });
    if (action === "replace") await (await start()).cancel();
    if (action !== "cancel" && action !== "abort") {
      expect((await reader.read()).value).toEqual({
        type: "ended",
        reason: action === "replace" ? "replaced" : "failure",
      });
    }
    expect((await reader.read()).done).toBe(true);
    expect((await open.mock.results[0].value).close).toHaveBeenCalledOnce();
  },
);

it("does not expose opening errors", async () => {
  const { start, open } = fixture();
  open.mockRejectedValueOnce(new Error("untrusted detail"));
  const reader = await start();
  expect((await reader.read()).value).toEqual({ type: "ended", reason: "failure" });
});
