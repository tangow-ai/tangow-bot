import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream } from "node:stream/web";
import type { LiveVoiceEvent, LiveVoiceRequest, LiveVoiceSession } from "@tangow/adapter-kit";
import { getLogger } from "@tangow/logging";
import { z } from "zod";
import { connect, TOOL_NAME } from "./gemini-live-connection.js";

const MAX_TEXT_CHARS = 20_000;
const MAX_ID_CHARS = 1_000;
const MAX_WAITING_EVENTS = 100;
const MAX_WAITING_WORDS = 10;
const MAX_WARNINGS = 20;

const eventSchema = z.discriminatedUnion("event_type", [
  z.object({
    event_type: z.literal("output.transcript.start"),
    transcript_id: z.string().max(MAX_ID_CHARS),
    source: z.enum(["user", "model"]),
  }),
  z.object({
    event_type: z.literal("output.transcript.delta"),
    transcript_id: z.string(),
    transcription_type: z.string(),
    text: z.string(),
  }),
  z.object({ event_type: z.literal("output.transcript.stop"), transcript_id: z.string() }),
  z.object({ event_type: z.literal("function_call"), call_id: z.string().regex(/^[\w-]{1,128}$/) }),
  z.object({ event_type: z.literal("interaction.status_update"), status: z.string() }),
  z.object({ event_type: z.literal("output.interrupted") }),
  z.object({ event_type: z.literal("interaction.completed") }),
  z.object({ event_type: z.literal("interaction.requires_reconnection") }),
  z.object({
    event_type: z.literal("error"),
    error: z.object({
      code: z
        .string()
        .regex(/^[\w.-]{1,64}$/)
        .optional()
        .catch(undefined),
    }),
  }),
]);

type Source = "user" | "model";
const SOURCES = ["user", "model"] as const;

const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);
const joined = (text: string, more: string) => (text + more).slice(0, MAX_TEXT_CHARS);

function queue<T>() {
  let output!: ReadableStreamDefaultController<T>;
  const stream = new ReadableStream<T>({
    start(controller) {
      output = controller;
    },
  });
  return { output, values: stream.values({ preventCancel: true }) };
}

export async function openLiveSession(
  request: LiveVoiceRequest,
  signal: AbortSignal,
): Promise<LiveVoiceSession> {
  const { sdpAnswer, remove } = await connect(request, signal);
  const events = queue<LiveVoiceEvent>();
  const toApp = queue<string>();
  const speaking: Partial<Record<Source, { id: string; text: string }>> = {};
  let finished: { turnId: string; text: string } | undefined;
  let reply = "";
  let ending: Promise<void> | undefined;
  let warnings = 0;

  function end() {
    if (ending) return;
    ending = remove();
    signal.removeEventListener("abort", end);
    events.output.close();
    toApp.output.close();
  }

  function warn(message: string, fields: Record<string, unknown>) {
    if (++warnings <= MAX_WARNINGS) getLogger().warn(message, fields);
  }

  function unavailable() {
    events.output.enqueue({ type: "ended", reason: "unavailable" });
    end();
  }

  function say() {
    // Each text holds the one before it, so those that a slow reader misses must not end the session.
    if (events.output.desiredSize! <= -MAX_WAITING_WORDS) return;
    const text = joined(reply, ` ${speaking.model?.text ?? ""}`).trim();
    if (hasWords(text)) events.output.enqueue({ type: "saying", text });
  }

  function dropReply() {
    if (reply || speaking.model?.text) events.output.enqueue({ type: "saying", text: "" });
    delete speaking.model;
    reply = "";
  }

  function receive(message: string) {
    if (ending) return;
    if (events.output.desiredSize! <= -MAX_WAITING_EVENTS) return unavailable();
    const event = parseEvent(message, warn);
    if (!event) return;
    if (event.event_type === "output.transcript.start") {
      speaking[event.source] = { id: event.transcript_id, text: "" };
    } else if (event.event_type === "output.transcript.delta") {
      const source = speakerOf(event.transcript_id);
      const transcript = source && speaking[source];
      if (!transcript || event.transcription_type !== "final") return;
      transcript.text = joined(transcript.text, event.text);
      if (source === "model") say();
    } else if (event.event_type === "output.transcript.stop") {
      const source = speakerOf(event.transcript_id);
      const text = source && speaking[source]?.text.trim();
      if (!source) return;
      delete speaking[source];
      if (!text || !hasWords(text)) return;
      if (source === "user") {
        finished = { turnId: event.transcript_id, text };
        events.output.enqueue({ type: "speech" });
        events.output.enqueue({ type: "turn", role: "person", ...finished });
      }
      // A call can still follow, and the person's words would then be a request, not small talk.
      else if (finished) reply = joined(reply, ` ${text}`);
      else events.output.enqueue({ type: "turn", role: "voice", text });
    } else if (event.event_type === "function_call") {
      if (finished) events.output.enqueue({ type: "request", id: event.call_id, ...finished });
      else {
        // An unanswered call stops the voice from making any other.
        answer(event.call_id, "There is nothing else to pass on.");
        dropReply();
      }
      delete speaking.model;
      finished = undefined;
      reply = "";
    } else if (event.event_type === "interaction.status_update") {
      if (event.status !== "idle") return;
      if (reply) events.output.enqueue({ type: "turn", role: "voice", text: reply.trim() });
      finished = undefined;
      reply = "";
    } else if (event.event_type === "output.interrupted") {
      dropReply();
    } else if (event.event_type === "interaction.completed") {
      events.output.enqueue({ type: "ended", reason: "finished" });
      end();
    } else if (event.event_type === "interaction.requires_reconnection") {
      unavailable();
    } else warn("live voice provider error", { code: event.error.code });
  }

  function answer(call_id: string, text: string) {
    const result = { call_id, name: TOOL_NAME, is_error: false, result: { answer: text } };
    toApp.output.enqueue(JSON.stringify({ event_type: "function_result", ...result }));
  }

  function speakerOf(id: string) {
    return SOURCES.find((source) => speaking[source]?.id === id);
  }

  signal.addEventListener("abort", end);
  return {
    sdpAnswer,
    events: events.values,
    relay: { toApp: toApp.values, receive },
    async answer(requestId, text) {
      if (!ending) answer(requestId, text);
    },
    async close() {
      end();
      await ending;
    },
  };
}

const KNOWN_EVENTS = new Set<unknown>(
  eventSchema.options.map(({ shape }) => shape.event_type.value),
);

function parseEvent(
  message: string,
  warn: (message: string, fields: Record<string, unknown>) => void,
) {
  let raw: unknown;
  try {
    raw = JSON.parse(message);
  } catch {
    return undefined;
  }
  const event = eventSchema.safeParse(raw);
  if (event.success) return event.data;
  const type = (raw as { event_type?: unknown } | null)?.event_type;
  if (KNOWN_EVENTS.has(type)) warn("live voice event not understood", { type });
  return undefined;
}
