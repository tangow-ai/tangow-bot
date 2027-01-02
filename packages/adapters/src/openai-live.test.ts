import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { json } from "node:stream/consumers";
import { setImmediate } from "node:timers/promises";
import { inspect } from "node:util";
import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { WebSocket } from "ws";
import { WebSocketServer } from "ws";
import { liveVoiceConformance } from "./live-voice.conformance.js";
import { openLiveSession } from "./openai-live.js";
import { OpenAIVoiceProvider } from "./openai-voice.js";

const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "fixture-account" } };
const token = `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
const request = {
  credential: { kind: "subscription" as const, token },
  sdpOffer: "fixture-offer",
  instructions: "Answer briefly",
  voiceId: "fixture-voice",
};
const secrets = [token, "fixture-account", "fixture-session", "fixture-offer", "fixture-answer"];

type Frame = { type: string; [field: string]: unknown };

const said = (text: string) => ({ type: "input_transcript.added", item: { text } });
const spoken = (text: string) => ({ type: "output_transcript.added", item: { text } });
const began = (id: string, transcript: string) => ({
  type: "turn.created",
  turn: { id, role: "assistant", transcript },
});
const asked = (id: string, turn: string, text: string) => ({
  type: "delegation.created",
  item: { id, content: [{ type: "input_text", text }], user_bidi_turn_id: turn },
});
const spoke = (role: "user" | "assistant", transcript: string, id = "turn-1") => ({
  type: "turn.done",
  turn: { id, role, transcript },
});

afterEach(() => {
  vi.useRealTimers();
});

async function fakeProvider({
  status = 201,
  headers = { location: "/v1/calls/fixture-session" } as Record<string, string>,
  answer = "fixture-answer",
  upgrade = "accept" as "accept" | "refuse" | "redirect" | "ignore",
  confirmsClose = true,
} = {}) {
  const calls: { headers: IncomingHttpHeaders; body: unknown }[] = [];
  const upgrades: { path?: string; headers: IncomingHttpHeaders; socket: Duplex }[] = [];
  const received: Frame[] = [];
  const answers: [string, string][] = [];
  let peer: WebSocket | undefined;
  const http = createServer(async (req, res) => {
    calls.push({ headers: req.headers, body: await json(req) });
    if (status) res.writeHead(status, headers).end(answer);
  });
  const sockets = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    upgrades.push({ path: req.url, headers: req.headers, socket });
    if (upgrade === "refuse") socket.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
    if (upgrade === "redirect") socket.end("HTTP/1.1 302 Found\r\nlocation: /elsewhere\r\n\r\n");
    if (upgrade !== "accept") return void socket.resume().once("end", () => socket.end());
    sockets.handleUpgrade(req, socket, head, (ws) => {
      peer = ws;
      ws.on("message", (data) => {
        const frame = JSON.parse(String(data));
        received.push(frame);
        if (frame.type === "delegation.context.append")
          answers.push([frame.delegation_item_id, frame.content[0].text]);
        if (frame.type === "session.close" && confirmsClose) {
          ws.send(JSON.stringify(said(" Late")));
          ws.send(JSON.stringify({ type: "session.closed", reason: "client_request" }));
        }
      });
    });
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  function stop() {
    for (const { socket } of upgrades) socket.destroy();
    http.close();
    http.closeAllConnections();
  }
  onTestFinished(stop);
  const host = `127.0.0.1:${(http.address() as AddressInfo).port}`;
  return {
    calls,
    upgrades,
    received,
    answers,
    stop,
    push: (frame: Frame | string) =>
      peer!.send(typeof frame === "string" ? frame : JSON.stringify(frame)),
    open: (signal = new AbortController().signal) =>
      openLiveSession(request, signal, {
        calls: `http://${host}/calls`,
        sessions: `ws://${host}/live/`,
      }),
    answersPing: () => {
      const answer = Promise.race([
        once(peer!, "pong").then(() => true),
        once(peer!, "close").then(() => false),
      ]);
      peer!.ping();
      return answer;
    },
    disconnected: async () => {
      const { socket } = upgrades[0]!;
      if (!socket.destroyed) await once(socket, "close");
    },
  };
}

function captureLogs() {
  const previous = getLogger();
  const sink = createTestSink();
  installLogger(createLogger({ service: "api", sinks: [sink] }));
  onTestFinished(() => installLogger(previous));
  return sink;
}

async function collect(session: LiveVoiceSession) {
  const events: LiveVoiceEvent[] = [];
  for await (const event of session.events) events.push(event);
  return events;
}

liveVoiceConformance("OpenAI live voice", async (signal) => {
  const provider = await fakeProvider();
  const session = await provider.open(signal);
  function push(event: LiveVoiceEvent) {
    if (event.type === "speech") provider.push(said(" Check"));
    if (event.type === "saying") provider.push(spoken(event.text));
    if (event.type === "request") provider.push(asked(event.id, "turn-1", event.text));
    if (event.type === "turn")
      provider.push(spoke(event.role === "person" ? "user" : "assistant", event.text));
    if (event.type === "ended") provider.push({ type: "session.closed", reason: "expired" });
  }
  const { answers, disconnected } = provider;
  return { session, push, answers, disconnected };
});

describe("opening", () => {
  it("ties the app's offer and the server's socket to one session, as the same account", async () => {
    const { open, calls, upgrades } = await fakeProvider();
    expect((await open()).sdpAnswer).toBe("fixture-answer");
    expect(calls[0]!.body).toMatchObject({
      sdp: "fixture-offer",
      session: {
        instructions: "Answer briefly",
        audio: { output: { voice: "fixture-voice" } },
      },
    });
    expect(upgrades[0]!.path).toBe("/live/fixture-session");
    const identity = { authorization: `Bearer ${token}`, "chatgpt-account-id": "fixture-account" };
    expect(calls[0]!.headers).toMatchObject(identity);
    expect(upgrades[0]!.headers).toMatchObject(identity);
  });

  it.each([
    ["an API key", { kind: "api-key" as const, token }],
    ["a token without an account", { kind: "subscription" as const, token: "fixture" }],
  ])("refuses %s before any call", async (_, credential) => {
    const fetched = vi.spyOn(globalThis, "fetch");
    onTestFinished(() => fetched.mockRestore());
    const context = {
      operationId: "voice",
      traceId: "voice",
      spaceId: "w",
      userId: "u",
      signal: new AbortController().signal,
    };
    await expect(
      new OpenAIVoiceProvider().openLiveSession({ ...request, credential }, context),
    ).rejects.toThrow("Live voice needs a ChatGPT sign-in.");
    expect(fetched).not.toHaveBeenCalled();
  });

  it.each([
    ["a refused call", { status: 429, answer: secrets.join() }, 429],
    ["a redirect", { status: 307, headers: { location: "/elsewhere" } }, 307],
    ["an unusable session id", { headers: { location: "/calls/fixture-session?key=1" } }, 201],
    ["an empty answer", { answer: "" }, 201],
    ["a refused socket", { upgrade: "refuse" as const }, 403],
    ["a redirected socket", { upgrade: "redirect" as const }, 302],
  ])("reports only the status of %s", async (_, options, status) => {
    const logs = captureLogs();
    const provider = await fakeProvider(options);
    const error = await provider.open().catch((error: unknown) => error);
    expect(error).toBeInstanceOf(LiveVoiceError);
    expect(error).toMatchObject({ status });
    expect(provider.calls).toHaveLength(1);
    expect(provider.upgrades).toHaveLength("upgrade" in options ? 1 : 0);
    const written = inspect([error, logs.events], { depth: null, showHidden: true });
    for (const secret of secrets) expect(written).not.toContain(secret);
  });

  it("reports no status when the provider cannot be reached", async () => {
    const { open, stop } = await fakeProvider();
    stop();
    const error = await open().catch((error: unknown) => error);
    expect(error).toBeInstanceOf(LiveVoiceError);
    expect(error).toHaveProperty("status", undefined);
    expect(error).not.toHaveProperty("cause");
  });

  it.each([
    ["the call is unanswered", { status: 0 }, "calls" as const],
    ["the socket is opening", { upgrade: "ignore" as const }, "upgrades" as const],
  ])("stops when aborted while %s", async (_, options, reached) => {
    const provider = await fakeProvider(options);
    const controller = new AbortController();
    const opening = expect(provider.open(controller.signal)).rejects.toThrow("aborted");
    await vi.waitFor(() => expect(provider[reached]).toHaveLength(1));
    controller.abort();
    await opening;
    if (reached === "upgrades") await provider.disconnected();
    else expect(provider.upgrades).toHaveLength(0);
  });

  it("opens no socket when aborted as the answer is decoded", async () => {
    const { open, upgrades } = await fakeProvider();
    const controller = new AbortController();
    const { decode } = TextDecoder.prototype;
    const decoding = vi.spyOn(TextDecoder.prototype, "decode").mockImplementation(function (
      this: TextDecoder,
      ...args
    ) {
      const text = decode.apply(this, args);
      if (text === "fixture-answer") controller.abort();
      return text;
    });
    onTestFinished(() => decoding.mockRestore());
    await expect(open(controller.signal)).rejects.toThrow("aborted");
    expect(upgrades).toHaveLength(0);
  });
});

describe("events", () => {
  it("turns a whole provider session into requests and turns", async () => {
    const { open, push } = await fakeProvider();
    const session = await open();
    const { events } = JSON.parse(
      readFileSync(new URL("./fixtures/openai-live-turn.json", import.meta.url), "utf8"),
    );
    for (const event of events) push(event);
    expect(await collect(session)).toEqual([
      { type: "speech" },
      { type: "speech" },
      { type: "request", id: "request-1", turnId: "turn-1", text: "Water the ferns" },
      { type: "turn", role: "person", turnId: "turn-1", text: "Water the ferns." },
      { type: "saying", text: "Looking" },
      { type: "turn", role: "voice", text: "Looking into it." },
      { type: "ended", reason: "finished" },
    ]);
  });

  it.each([
    [
      "a sentence added in the same turn, even after the turn is done",
      [
        asked("a", "turn-1", "Water the ferns"),
        spoke("user", "Water the ferns. And the moss"),
        asked("b", "turn-1", "Water the ferns. And the moss"),
        asked("c", "turn-1", "Water the ferns. And the moss."),
      ],
      ["Water the ferns", "And the moss"],
    ],
    [
      "the same word in a new turn, but not a late repeat of the old one",
      [asked("a", "turn-1", "Yes"), asked("b", "turn-2", "Yes"), asked("c", "turn-1", "Yes.")],
      ["Yes", "Yes"],
    ],
  ])("requests %s", async (_, frames, texts) => {
    const { open, push } = await fakeProvider();
    const session = await open();
    for (const frame of frames) push(frame);
    push({ type: "session.closed" });
    const events = await collect(session);
    expect(events.flatMap((event) => (event.type === "request" ? [event.text] : []))).toEqual(
      texts,
    );
  });

  it("gives the words of each reply so far, even when an interrupted one ends late", async () => {
    const { open, push } = await fakeProvider();
    const session = await open();
    push(spoken(" Three"));
    push(began("a", " Three"));
    push(spoken(" items"));
    push(said(" Stop"));
    push(spoken(" Okay"));
    push(began("b", " Okay"));
    push(spoke("assistant", " Three items", "a"));
    push(spoken(", stopped."));
    push(spoke("assistant", " Okay, stopped.", "b"));
    push(spoken(" Bye"));
    push({ type: "session.closed" });
    const events = await collect(session);
    expect(events.flatMap((event) => (event.type === "saying" ? [event.text] : []))).toEqual([
      "Three",
      "Three items",
      "Three items Okay",
      "Okay",
      "Okay, stopped.",
      "Bye",
    ]);
  });

  it("ignores blank turns, wordless sound, audio and frames it cannot read", async () => {
    const { open, push } = await fakeProvider();
    const session = await open();
    const parse = vi.spyOn(JSON, "parse");
    onTestFinished(() => parse.mockRestore());
    push(spoke("assistant", "\n\n"));
    push(said(" ."));
    push(spoken(" ."));
    push({ type: "session.input_audio.append", audio: "fixture-audio" });
    push({ type: "session.output_audio.delta", delta: "fixture-audio" });
    push("not json");
    push({ type: "session.closed" });
    expect(await collect(session)).toEqual([{ type: "ended", reason: "finished" }]);
    expect(parse.mock.calls.join()).not.toContain("fixture-audio");
  });

  it("logs only a short, plain provider error code and nothing it quotes", async () => {
    const logs = captureLogs();
    const { open, push } = await fakeProvider();
    const session = await open();
    const long = "a".repeat(65);
    const message = `${secrets} Water the ferns`;
    push({ type: "error", error: { code: "invalid_value", message } });
    push({ type: "error", error: { code: long } });
    push({ type: "error", error: { code: "Water the ferns" } });
    push({ type: "session.closed" });
    expect(await collect(session)).toEqual([{ type: "ended", reason: "finished" }]);
    expect(logs.events).toHaveLength(3);
    const written = inspect(logs.events, { depth: null });
    expect(written).toContain("invalid_value");
    for (const secret of [...secrets, "ferns", long]) expect(written).not.toContain(secret);
  });

  it("warns with the type alone when a known event cannot be read", async () => {
    const logs = captureLogs();
    const { open, push } = await fakeProvider();
    const session = await open();
    push({ type: "delegation.created", item: { id: "a", content: "Water the ferns" } });
    push({ type: "turn.delta", delta: " the ferns" });
    push({ type: "session.closed" });
    expect(await collect(session)).toEqual([{ type: "ended", reason: "finished" }]);
    expect(logs.events).toHaveLength(1);
    const written = inspect(logs.events, { depth: null });
    expect(written).toContain("delegation.created");
    expect(written).not.toContain("ferns");
  });

  const turn = (
    role: "user" | "assistant",
    start_ms?: number | string,
    end_ms?: number | string,
  ) => {
    const { type, turn } = spoke(role, "Water the ferns");
    return { type, turn: { ...turn, start_ms, end_ms } };
  };

  it("logs only how long each reply to the person took", async () => {
    const logs = captureLogs();
    const { open, push } = await fakeProvider();
    const session = await open();
    push(turn("assistant", 0, 500));
    push(turn("user", 1000, 1600));
    push(turn("assistant", 2400, 3400));
    push(turn("assistant", 9000, 9500));
    push(turn("user", 10000, 11000));
    push(turn("assistant", 10800, 12000));
    push(turn("user", 13000));
    push(turn("assistant", 14000, 15000));
    push(turn("user", 16000, 17000));
    push(turn("assistant"));
    push(turn("user", "18000", "19000"));
    push(turn("assistant", "19300", "20000"));
    push({ type: "session.closed" });
    await collect(session);
    expect(logs.events).toEqual(
      [
        { afterMs: 800, first: true },
        { afterMs: 300, first: false },
      ].map((reply) => ({
        timestamp: expect.any(String),
        level: "info",
        message: "live voice reply",
        "service.name": "api",
        ...reply,
      })),
    );
  });

  it("does not count the bot's own work as a slow reply", async () => {
    const logs = captureLogs();
    const { open, push } = await fakeProvider();
    const session = await open();
    push(turn("user", 1000, 2000));
    for await (const _ of session.events) break;
    await session.answer("request-1", "Your ferns are watered.");
    push(turn("assistant", 22000, 23000));
    push({ type: "session.closed" });
    await collect(session);
    expect(logs.events).toEqual([]);
  });

  it("ends as unavailable when the provider's socket drops", async () => {
    const { open, upgrades } = await fakeProvider();
    const session = await open();
    upgrades[0]!.socket.destroy();
    expect(await collect(session)).toEqual([{ type: "ended", reason: "unavailable" }]);
  });
});

describe("ending", () => {
  it("asks the provider to close once, and destroys the socket on its confirmation", async () => {
    const { open, received, disconnected } = await fakeProvider();
    const controller = new AbortController();
    const session = await open(controller.signal);
    controller.abort();
    await session.close();
    expect(received).toEqual([{ type: "session.close" }]);
    await disconnected();
  });

  it("destroys the socket after one second when the provider never confirms", async () => {
    const { open, received, answersPing, disconnected } = await fakeProvider({
      confirmsClose: false,
    });
    const controller = new AbortController();
    await open(controller.signal);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    controller.abort();
    while (!received.length) await setImmediate();
    vi.advanceTimersByTime(999);
    expect(await answersPing()).toBe(true);
    vi.advanceTimersByTime(1);
    await disconnected();
  });

  it("survives an abort after its reader stopped early", async () => {
    const { open, push, disconnected } = await fakeProvider();
    const controller = new AbortController();
    const session = await open(controller.signal);
    push(said(" Water"));
    for await (const _ of session.events) break;
    controller.abort();
    await disconnected();
  });
});
