import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream } from "node:stream/web";
import type { LiveVoiceEvent, LiveVoiceRequest, LiveVoiceSession } from "@tangow/adapter-kit";
import { getLogger } from "@tangow/logging";
import { z } from "zod";
import { connect, TOOL_NAME } from "./gemini-live-connection.js";

const MAX_TEXT_CHARS = 20_000;
const MAX_ID_CHARS = 1_000;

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
  const speaking: Partial<Record<Source, { id: string; text: string; sent: number }>> = {};
  let finished: { turnId: string; text: string } | undefined;
  let reply = "";
  let ending: Promise<void> | undefined;

  function end() {
    if (ending) return;
    ending = remove();
    signal.removeEventListener("abort", end);
    events.output.close();
    toApp.output.close();
  }

  function receive(message: string) {
    const event = ending ? undefined : parseEvent(message);
    if (!event) return;
    if (event.event_type === "output.transcript.start") {
      speaking[event.source] = { id: event.transcript_id, text: "", sent: 0 };
    } else if (event.event_type === "output.transcript.delta") {
      const source = speakerOf(event.transcript_id);
      const transcript = source && speaking[source];
      if (!transcript || event.transcription_type !== "final") return;
      transcript.text = joined(transcript.text, event.text);
      if (source === "user" && hasWords(event.text)) events.output.enqueue({ type: "speech" });
    } else if (event.event_type === "output.transcript.stop") {
      const source = speakerOf(event.transcript_id);
      const text = source && speaking[source]?.text.trim();
      if (!source) return;
      if (source === "user") finishSentence();
      // A call can still follow, and the person's words would then be a request, not small talk.
      else if (finished) reply = joined(reply, ` ${text}`);
      else if (text) events.output.enqueue({ type: "turn", role: "voice", text });
      delete speaking[source];
    } else if (event.event_type === "function_call") {
      const heard = finished ?? takeOpenSentence();
      if (heard) events.output.enqueue({ type: "request", id: event.call_id, ...heard });
      // An unanswered call stops the voice from making any other.
      else answer(event.call_id, "There was no new request.");
      if (hasWords(unsent())) events.output.enqueue({ type: "speech" });
      delete speaking.model;
      finished = undefined;
      reply = "";
    } else if (event.event_type === "interaction.status_update") {
      if (event.status !== "idle") return;
      if (reply.trim()) events.output.enqueue({ type: "turn", role: "voice", text: reply.trim() });
      finished = undefined;
      reply = "";
    } else if (event.event_type === "output.interrupted") {
      delete speaking.model;
      reply = "";
    } else if (event.event_type === "interaction.completed") {
      events.output.enqueue({ type: "ended", reason: "finished" });
      end();
    } else if (event.event_type === "interaction.requires_reconnection") {
      events.output.enqueue({ type: "ended", reason: "unavailable" });
      end();
    } else getLogger().warn("live voice provider error", { code: event.error.code });
  }

  function unsent() {
    return speaking.user?.text.slice(speaking.user.sent) ?? "";
  }

  function takeOpenSentence() {
    const text = unsent().trim();
    if (!speaking.user || !hasWords(text)) return undefined;
    speaking.user.sent = speaking.user.text.length;
    return { turnId: speaking.user.id, text };
  }

  function finishSentence() {
    const { user } = speaking;
    if (!user || !hasWords(user.text)) return;
    const turnId = finished?.turnId ?? user.id;
    const earlier = finished ? `${finished.text} ` : "";
    const text = joined(earlier, user.text.trim());
    events.output.enqueue({ type: "turn", role: "person", turnId, text });
    if (hasWords(unsent())) finished = { turnId, text: joined(earlier, unsent().trim()) };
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

function parseEvent(message: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(message);
  } catch {
    return undefined;
  }
  const event = eventSchema.safeParse(raw);
  if (event.success) return event.data;
  const type = (raw as { event_type?: unknown } | null)?.event_type;
  if (KNOWN_EVENTS.has(type)) getLogger().warn("live voice event not understood", { type });
  return undefined;
}
