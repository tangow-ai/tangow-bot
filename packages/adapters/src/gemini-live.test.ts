import { readFileSync } from "node:fs";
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

liveVoiceConformance("Gemini live voice", async (signal) => {
  const { session, remove } = await open(signal);
  const answers: [string, string][] = [];
  void (async () => {
    for await (const message of session.relay!.toApp) {
      const { call_id, result } = JSON.parse(message);
      answers.push([call_id, result.answer]);
    }
  })();
  let turns = 0;
  function pushEvent(event: LiveVoiceEvent) {
    if (event.type === "speech")
      push(session, started("user", "turn-1"), added("turn-1", "Check my list"));
    if (event.type === "request") push(session, called(event.id));
    if (event.type === "turn" && event.role === "person")
      push(session, added(event.turnId, "."), stopped(event.turnId));
    if (event.type === "turn" && event.role === "voice") {
      const id = `said-${++turns}`;
      push(session, started("model", id), added(id, event.text), stopped(id));
    }
    if (event.type === "ended") push(session, completed);
  }
  const disconnected = async () => expect(remove).toHaveBeenCalledOnce();
  return { session, push: pushEvent, answers, disconnected };
});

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
      { type: "turn", role: "voice", text: "Their leaves hold chlorophyll." },
      { type: "speech" },
      { type: "turn", role: "person", turnId: "heard-2", text: "Water the ferns." },
      { type: "request", id: "call-1", turnId: "heard-2", text: "Water the ferns." },
      { type: "turn", role: "voice", text: "Looking into it." },
      { type: "ended", reason: "finished" },
    ]);
  });

  it.each([
    [
      "nothing for a call without new words",
      [
        ...said("a", "Water the ferns."),
        called("1"),
        called("2"),
        ...said("b", "…"),
        started("user", "c"),
        added("c", "…"),
        called("3"),
      ],
      ["Water the ferns."],
    ],
    [
      "nothing for a call after the voice has finished its turn",
      [...said("a", "Thanks."), status("idle"), called("1")],
      [],
    ],
    [
      "words added to a sentence after its call",
      [
        started("user", "a"),
        added("a", "Water the ferns"),
        called("1"),
        added("a", " and the moss."),
        called("2"),
      ],
      ["Water the ferns", "and the moss."],
    ],
    [
      "words that the person starts to say as the voice finishes",
      [
        started("user", "a"),
        added("a", "Water"),
        status("idle"),
        added("a", " the ferns."),
        called("1"),
      ],
      ["Water the ferns."],
    ],
    [
      "none of the words that the voice answered while the person starts to speak",
      [
        ...said("a", "Thanks."),
        started("user", "b"),
        added("b", "Water"),
        status("idle"),
        called("1"),
      ],
      ["Water"],
    ],
    [
      "the same word again when it is said again",
      [...said("a", "Yes."), called("1"), ...said("b", "Yes."), called("2")],
      ["Yes.", "Yes."],
    ],
    [
      "no text that is still a guess",
      [
        started("user", "a"),
        added("a", "Water the fans", "interim"),
        added("a", "Water the ferns"),
        called("1"),
      ],
      ["Water the ferns"],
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
      "gives two sentences and their one request the same id",
      [...said("a", "Water the ferns."), ...said("b", "And the moss."), called("1")],
      [
        "a: Water the ferns.",
        "a: Water the ferns. And the moss.",
        "request a: Water the ferns. And the moss.",
      ],
    ],
    [
      "drops an interrupted reply and keeps the person's words",
      [
        ...said("a", "How are ferns green?"),
        started("model", "x"),
        added("x", "Their leaves"),
        { event_type: "output.interrupted" },
        stopped("x"),
        ...said("b", "In winter too?"),
        ...replied("y", "Yes, they are."),
        status("idle"),
      ],
      [
        "a: How are ferns green?",
        "a: How are ferns green? In winter too?",
        "voice: Yes, they are.",
      ],
    ],
    [
      "leaves a sentence still being said for the next request",
      [
        ...said("a", "Water the ferns."),
        started("user", "b"),
        added("b", "And the"),
        called("1"),
        added("b", " moss."),
        stopped("b"),
        called("2"),
      ],
      [
        "a: Water the ferns.",
        "request a: Water the ferns.",
        "b: And the moss.",
        "request b: And the moss.",
      ],
    ],
    [
      "joins the phrases of one reply",
      [
        ...said("a", "Hello."),
        ...replied("x", "Hello."),
        ...replied("y", "How are you?"),
        status("idle"),
      ],
      ["a: Hello.", "voice: Hello. How are you?"],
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

  it("bounds the text that a modified app can make it keep", async () => {
    const { session } = await open();
    const chunk = "fern ".repeat(3_000);
    push(
      session,
      started("user", "a"),
      ...Array(5).fill(added("a", chunk)),
      called("1"),
      stopped("a"),
      completed,
    );
    for (const event of await collect(session))
      if ("text" in event) expect(event.text.length).toBeLessThanOrEqual(20_000);
  });

  it("ignores what it cannot read and logs no words", async () => {
    const logs = captureLogs();
    const { session } = await open();
    session.relay!.receive("not json: the ferns");
    const long = "a".repeat(1_001);
    push(session, started("user", long), added(long, "the ferns"));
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

it("deletes the session once when aborted and then closed, and ignores later messages", async () => {
  const controller = new AbortController();
  const { session, remove } = await open(controller.signal);
  controller.abort();
  await session.close();
  push(session, ...said("a", "Too late."), called("1"));
  expect(await collect(session)).toEqual([]);
  expect(remove).toHaveBeenCalledOnce();
});

it("allows a request for words that were already heard when an earlier call came", async () => {
  const { session } = await open();
  push(session, ...said("a", "Water the ferns."), started("user", "b"), added("b", "Thanks."));
  push(session, called("1"), stopped("b"), called("2"), completed);
  const types = (await collect(session)).map((event) => event.type);
  expect(types.slice(types.indexOf("request"))).toEqual([
    "request",
    "speech",
    "turn",
    "request",
    "ended",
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
