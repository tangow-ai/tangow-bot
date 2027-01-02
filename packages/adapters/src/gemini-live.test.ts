import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { inspect } from "node:util";
import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { openLiveSession } from "./gemini-live.js";
import { connect } from "./gemini-live-connection.js";
import { liveVoiceConformance } from "./live-voice.conformance.js";

vi.mock("./gemini-live-connection.js", async (original) => ({
  ...(await original<typeof import("./gemini-live-connection.js")>()),
  connect: vi.fn(),
}));

const request = {
  credential: { kind: "api-key" as const, token: "fixture-key" },
  sdpOffer: "fixture-offer",
  instructions: "Answer briefly",
  voiceId: "fixture-voice",
};
const started = (source: "user" | "model", id: string) => ({
  event_type: "output.transcript.start",
  transcript_id: id,
  source,
});
const added = (id: string, text: string, transcription_type = "final") => ({
  event_type: "output.transcript.delta",
  transcript_id: id,
  transcription_type,
  text,
});
const stopped = (id: string) => ({ event_type: "output.transcript.stop", transcript_id: id });
const said = (id: string, text: string) => [started("user", id), added(id, text), stopped(id)];
const replied = (id: string, text: string) => [started("model", id), added(id, text), stopped(id)];
const called = (id: string, request = "Rewritten") => ({
  event_type: "function_call",
  call_id: id,
  name: "ask_backend",
  arguments: { request },
});
const status = (status: string) => ({ event_type: "interaction.status_update", status });
const completed = { event_type: "interaction.completed" };

async function open(signal = new AbortController().signal) {
  const remove = vi.fn(async () => {});
  vi.mocked(connect).mockResolvedValue({ sdpAnswer: "fixture-answer", remove });
  return { session: await openLiveSession(request, signal), remove };
}

function push(session: LiveVoiceSession, ...events: object[]) {
  for (const event of events) session.relay!.receive(JSON.stringify(event));
}

async function collect(session: LiveVoiceSession) {
  const events: LiveVoiceEvent[] = [];
  for await (const event of session.events) events.push(event);
  return events;
}

function captureLogs() {
  const previous = getLogger();
  const sink = createTestSink();
  installLogger(createLogger({ service: "api", sinks: [sink] }));
  onTestFinished(() => installLogger(previous));
  return sink;
}

liveVoiceConformance(
  "Gemini live voice",
  async (signal) => {
    const { session, remove } = await open(signal);
    const answers: [string, string][] = [];
    void (async () => {
      for await (const message of session.relay!.toApp) {
        const { call_id, result } = JSON.parse(message);
        answers.push([call_id, result.answer]);
      }
    })();
    function pushEvent(event: LiveVoiceEvent) {
      if (event.type === "request") push(session, called(event.id));
      if (event.type === "turn" && event.role === "person")
        push(session, ...said(event.turnId, event.text));
      if (event.type === "saying") push(session, started("model", "x"), added("x", event.text));
      if (event.type === "turn" && event.role === "voice") push(session, stopped("x"));
      if (event.type === "ended") push(session, completed);
    }
    const disconnected = async () => expect(remove).toHaveBeenCalledOnce();
    return { session, push: pushEvent, answers, disconnected };
  },
  { turnFirst: true },
);

describe("events", () => {
  it("turns a provider session into requests that hold only the person's new words", async () => {
    const { session } = await open();
    const { events } = JSON.parse(
      readFileSync(new URL("./fixtures/gemini-live-turns.json", import.meta.url), "utf8"),
    );
    push(session, ...events);
    expect(await collect(session)).toEqual([
      { type: "speech" },
      { type: "turn", role: "person", turnId: "heard-1", text: "How are ferns green?" },
      { type: "saying", text: "Their leaves hold" },
      { type: "saying", text: "Their leaves hold chlorophyll." },
      { type: "turn", role: "voice", text: "Their leaves hold chlorophyll." },
      { type: "speech" },
      { type: "turn", role: "person", turnId: "heard-2", text: "Water the ferns." },
      { type: "saying", text: "Looking into it." },
      { type: "request", id: "call-1", turnId: "heard-2", text: "Water the ferns." },
      { type: "ended", reason: "finished" },
    ]);
  });

  it.each([
    [
      "nothing for a call without new words",
      [...said("a", "Water the ferns."), called("1"), called("2"), ...said("b", "…"), called("3")],
      ["Water the ferns."],
    ],
    [
      "nothing for a call after the voice has finished its turn",
      [...said("a", "Thanks."), status("idle"), called("1")],
      [],
    ],
    [
      "no text that is still a guess",
      [
        started("user", "a"),
        added("a", "Water the fans", "interim"),
        added("a", "Water the ferns."),
        stopped("a"),
        called("1"),
      ],
      ["Water the ferns."],
    ],
  ])("requests %s", async (_, frames, texts) => {
    const { session } = await open();
    push(session, ...frames, completed);
    const events = await collect(session);
    expect(events.flatMap((event) => (event.type === "request" ? [event.text] : []))).toEqual(
      texts,
    );
  });

  it.each([
    [
      "drops a waiting phrase that ends before the call",
      [
        ...said("a", "Water the ferns."),
        ...replied("x", "Looking into it."),
        status("in_progress"),
        called("1"),
        status("idle"),
      ],
      ["a: Water the ferns.", "request a: Water the ferns."],
    ],
    [
      "requests the last of two sentences and keeps the first as a turn",
      [...said("a", "Water the ferns."), ...said("b", "And the moss."), called("1")],
      ["a: Water the ferns.", "b: And the moss.", "request b: And the moss."],
    ],
    [
      "keeps a sentence that was still open at the call",
      [started("user", "a"), added("a", "Water"), called("1"), added("a", " it."), stopped("a")],
      ["a: Water it."],
    ],
    [
      "drops an interrupted reply and keeps the person's words",
      [
        ...said("a", "How are ferns green?"),
        ...replied("w", "Let me think."),
        started("model", "x"),
        added("x", "Their leaves"),
        started("user", "b"),
        added("b", "In winter too?"),
        { event_type: "output.interrupted" },
        stopped("x"),
        stopped("b"),
        ...replied("y", "Yes, they are."),
        status("idle"),
      ],
      ["a: How are ferns green?", "b: In winter too?", "voice: Yes, they are."],
    ],
    [
      "joins the phrases of one reply and gives it once",
      [
        ...said("a", "Hello."),
        ...replied("x", "Hello."),
        ...replied("y", "How are you?"),
        status("idle"),
        status("idle"),
      ],
      ["a: Hello.", "voice: Hello. How are you?"],
    ],
    [
      "keeps the person's sentence for a call that follows an interruption",
      [
        ...said("a", "Water the ferns."),
        started("model", "x"),
        added("x", "Let me"),
        { event_type: "output.interrupted" },
        stopped("x"),
        called("call-1"),
      ],
      ["a: Water the ferns.", "request a: Water the ferns."],
    ],
  ])("%s", async (_, frames, expected) => {
    const { session } = await open();
    push(session, ...frames, completed);
    const events = await collect(session);
    expect(
      events.flatMap((event) => {
        if (event.type === "request") return [`request ${event.turnId}: ${event.text}`];
        if (event.type !== "turn") return [];
        return [`${event.role === "person" ? event.turnId : "voice"}: ${event.text}`];
      }),
    ).toEqual(expected);
  });

  it.each([
    [
      "adds the words being said to the phrases held back",
      [...said("a", "Hello."), ...replied("x", "Hello."), ...replied("y", "How are you?")],
      ["Hello.", "Hello. How are you?"],
    ],
    [
      "starts again after a reply that no call can follow",
      [...replied("x", "Three items."), ...replied("y", "Anything else?")],
      ["Three items.", "Anything else?"],
    ],
    [
      "drops an interrupted reply, with the phrases held back",
      [
        ...said("a", "Hello."),
        ...replied("x", "Hello."),
        started("model", "y"),
        { event_type: "output.interrupted" },
        ...replied("z", "Yes?"),
      ],
      ["Hello.", "", "Yes?"],
    ],
    [
      "drops the words that a call without new words cuts off",
      [started("model", "x"), added("x", "Let me"), called("1")],
      ["Let me", ""],
    ],
  ])("%s", async (_, frames, texts) => {
    const { session } = await open();
    push(session, ...frames, completed);
    const events = await collect(session);
    expect(events.flatMap((event) => (event.type === "saying" ? [event.text] : []))).toEqual(texts);
  });

  it("keeps the session open when the voice speaks at length during a slow send", async () => {
    const { session, remove } = await open();
    push(session, started("model", "x"), ...Array(500).fill(added("x", " fern")), stopped("x"));
    expect(remove).not.toHaveBeenCalled();
    push(session, completed);
    expect(await collect(session)).toContainEqual({
      type: "turn",
      role: "voice",
      text: Array(500).fill("fern").join(" "),
    });
  });

  it("bounds the text that a modified app can make it keep", async () => {
    const { session } = await open();
    const chunk = "fern ".repeat(3_000);
    push(
      session,
      started("user", "a"),
      ...Array(5).fill(added("a", chunk)),
      stopped("a"),
      called("1"),
      ...said("b", "Thanks."),
      ...replied("x", chunk),
      ...replied("y", chunk),
      status("idle"),
      completed,
    );
    for (const event of await collect(session))
      if ("text" in event) expect(event.text.length).toBeLessThanOrEqual(20_000);
  });

  it("ends the session when a modified app outruns a slow send", async () => {
    const { session, remove } = await open();
    for (let turn = 0; turn < 40; turn++) push(session, ...said(`${turn}`, "Hello."));
    expect(remove).not.toHaveBeenCalled();
    for (let turn = 40; turn < 1_000; turn++) push(session, ...said(`${turn}`, "Hello."));
    expect(remove).toHaveBeenCalledOnce();
    const events = await collect(session);
    expect(events.length).toBeLessThan(110);
    expect(events.at(-1)).toEqual({ type: "ended", reason: "unavailable" });
  });

  it("logs only the first events that a modified app sends to fill the log", async () => {
    const logs = captureLogs();
    const { session } = await open();
    for (let i = 0; i < 100; i++)
      push(session, { event_type: "error", error: { code: `code-${i}` } }, { event_type: "error" });
    expect(logs.events).toHaveLength(20);
  });

  it("ignores what it cannot read and logs no words", async () => {
    const logs = captureLogs();
    const { session } = await open();
    session.relay!.receive("not json: the ferns");
    const long = "a".repeat(1_001);
    push(session, ...said(long, "the ferns"));
    push(session, added("unknown", "the ferns"), {
      event_type: "function_call",
      call_id: "a".repeat(129),
      arguments: "the ferns",
    });
    push(session, {
      event_type: "error",
      error: { code: "invalid_request", message: "the ferns" },
    });
    push(session, { event_type: "error", error: { code: "the ferns" } }, completed);
    expect(await collect(session)).toEqual([{ type: "ended", reason: "finished" }]);
    const written = inspect(logs.events, { depth: null });
    expect(written).toContain("invalid_request");
    expect(written).toContain("function_call");
    expect(written).not.toContain("ferns");
  });
});

it("deletes the session once when aborted, waits for it on close and ignores later messages", async () => {
  const controller = new AbortController();
  const { session, remove } = await open(controller.signal);
  let deleted!: () => void;
  remove.mockReturnValue(new Promise((resolve) => (deleted = resolve)));
  controller.abort();
  const closing = session.close();
  expect(await Promise.race([closing, setImmediate("pending")])).toBe("pending");
  deleted();
  await closing;
  push(session, ...said("a", "Too late."), called("1"));
  expect(await collect(session)).toEqual([]);
  expect(remove).toHaveBeenCalledOnce();
});

it("allows a request for a sentence that was already open at an earlier call", async () => {
  const { session } = await open();
  push(
    session,
    ...said("a", "Water the ferns."),
    started("user", "b"),
    added("b", "And the moss."),
  );
  push(session, called("1"), stopped("b"), called("2"), completed);
  const { turnId, text } = { turnId: "b", text: "And the moss." };
  expect((await collect(session)).slice(2)).toEqual([
    { type: "request", id: "1", turnId: "a", text: "Water the ferns." },
    { type: "speech" },
    { type: "turn", role: "person", turnId, text },
    { type: "request", id: "2", turnId, text },
    { type: "ended", reason: "finished" },
  ]);
});

it("ends as unavailable when the provider is about to close the connection", async () => {
  const { session, remove } = await open();
  push(session, { event_type: "interaction.requires_reconnection" }, ...said("a", "Too late."));
  expect(await collect(session)).toEqual([{ type: "ended", reason: "unavailable" }]);
  expect(remove).toHaveBeenCalledOnce();
});

it("answers a call without new words, which would block every later one", async () => {
  const { session } = await open();
  push(session, called("1"));
  const { value } = await session.relay!.toApp[Symbol.asyncIterator]().next();
  expect(JSON.parse(value)).toMatchObject({ event_type: "function_result", call_id: "1" });
});
