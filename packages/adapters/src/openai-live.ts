import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream } from "node:stream/web";
import type { LiveVoiceEvent, LiveVoiceRequest, LiveVoiceSession } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import { getLogger } from "@tangow/logging";
import { WebSocket } from "ws";
import { z } from "zod";
import { chatgptAccountId } from "./chatgpt-account.js";
import { newWords } from "./openai-live-transcript.js";
import { readBodyCapped } from "./web-ssrf.js";

const SERVICE = {
  calls:
    "https://chatgpt.com/backend-api/codex/realtime/calls?intent=quicksilver&architecture=avas",
  sessions: "wss://api.openai.com/v1/live/",
};
const MODEL = "gpt-live-1.1-codex";
const MAX_ANSWER_BYTES = 256 * 1024;
const CLOSE_CONFIRMATION_MS = 1_000;

const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** The provider copies the whole conversation's sound to this socket, already carried by WebRTC. */
const AUDIO_FRAME = /^\{"type":"session\.(input|output)_audio\./;

const milliseconds = z
  .union([z.number(), z.string().min(1).pipe(z.coerce.number())])
  .optional()
  .catch(undefined);

const eventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("input_transcript.added"),
    item: z.object({ text: z.string() }),
  }),
  z.object({
    type: z.literal("output_transcript.added"),
    item: z.object({ text: z.string() }),
  }),
  z.object({
    type: z.literal("turn.created"),
    turn: z.object({
      id: z.string(),
      role: z.enum(["user", "assistant"]),
      transcript: z.string(),
    }),
  }),
  z.object({
    type: z.literal("delegation.created"),
    item: z.object({
      id: z.string(),
      content: z.array(z.object({ text: z.string() })),
      user_bidi_turn_id: z.string(),
    }),
  }),
  z.object({
    type: z.literal("turn.done"),
    turn: z.object({
      id: z.string(),
      role: z.enum(["user", "assistant"]),
      transcript: z.string(),
      start_ms: milliseconds,
      end_ms: milliseconds,
    }),
  }),
  z.object({ type: z.literal("session.closed") }),
  z.object({
    type: z.literal("error"),
    error: z.object({
      code: z
        .string()
        .regex(/^[\w.-]{1,64}$/)
        .optional()
        .catch(undefined),
    }),
  }),
]);

export async function openLiveSession(
  { credential, sdpOffer, instructions, voiceId }: LiveVoiceRequest,
  signal: AbortSignal,
  service = SERVICE,
): Promise<LiveVoiceSession> {
  const account = credential.kind === "subscription" && chatgptAccountId(credential.token);
  if (!account) throw new Error("Live voice needs a ChatGPT sign-in.");
  const headers = {
    authorization: `Bearer ${credential.token}`,
    "chatgpt-account-id": account,
    "openai-alpha": "quicksilver=v2",
    "session-id": crypto.randomUUID(),
    "thread-id": crypto.randomUUID(),
    "x-session-id": crypto.randomUUID(),
    originator: "tangow",
    "user-agent": "tangow/1",
  };
  const session = {
    model: MODEL,
    instructions,
    audio: { output: { voice: voiceId } },
    delegation: { type: "client", ack_filler: false },
  };
  const call = await createCall(service.calls, headers, { sdp: sdpOffer, session }, signal);
  signal.throwIfAborted();
  const socket = new WebSocket(service.sessions + call.id, { headers, followRedirects: false });
  return attach(socket, call.sdpAnswer, signal);
}

async function createCall(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
) {
  let status: number | undefined;
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    status = response.status;
    const id = response.headers.get("location")?.split("/").at(-1);
    const answer = await readBodyCapped(response, MAX_ANSWER_BYTES, signal);
    const sdpAnswer = new TextDecoder().decode(answer);
    if (response.ok && id && /^[\w-]+$/.test(id) && sdpAnswer) return { id, sdpAnswer };
  } catch {
    signal.throwIfAborted();
  }
  throw new LiveVoiceError(status);
}

async function attach(
  socket: WebSocket,
  sdpAnswer: string,
  signal: AbortSignal,
): Promise<LiveVoiceSession> {
  const transcriptByTurn = new Map<string, string>();
  let output!: ReadableStreamDefaultController<LiveVoiceEvent>;
  const events = new ReadableStream<LiveVoiceEvent>({
    start(controller) {
      output = controller;
    },
  });
  let ended = false;
  let confirmation: NodeJS.Timeout | undefined;
  let refusal: number | undefined;
  let personTurn: { endMs: number | undefined } | undefined;
  let firstReply = true;
  let reply: { turnId?: string; text: string } | undefined;

  function finish(reason?: "finished" | "unavailable") {
    if (ended) return;
    ended = true;
    if (reason) output.enqueue({ type: "ended", reason });
    output.close();
  }

  function end() {
    if (ended) return;
    finish();
    if (socket.readyState !== WebSocket.OPEN) return socket.terminate();
    // The provider keeps the app's sound connected when only this socket drops.
    socket.send(JSON.stringify({ type: "session.close" }));
    confirmation = setTimeout(() => socket.terminate(), CLOSE_CONFIRMATION_MS);
  }

  function say(text: string) {
    if (hasWords(text)) output.enqueue({ type: "saying", text: text.trim() });
  }

  function timeReply(startMs: number | undefined) {
    if (!personTurn) return;
    const { endMs } = personTurn;
    const reply = { first: firstReply };
    personTurn = undefined;
    firstReply = false;
    if (startMs === undefined || endMs === undefined || startMs < endMs) return;
    getLogger().info("live voice reply", { afterMs: startMs - endMs, ...reply });
  }

  function receive(event: z.infer<typeof eventSchema>) {
    if (event.type === "session.closed") {
      finish("finished");
      return socket.terminate();
    }
    if (ended) return;
    if (event.type === "input_transcript.added") {
      if (hasWords(event.item.text)) output.enqueue({ type: "speech" });
    } else if (event.type === "output_transcript.added") {
      reply = { ...reply, text: (reply?.text ?? "") + event.item.text };
      say(reply.text);
    } else if (event.type === "turn.created") {
      const { id: turnId, role, transcript } = event.turn;
      if (role === "user") return;
      // A turn is announced after its first words. An interrupted one can still be open by then.
      if (reply && !reply.turnId) reply.turnId = turnId;
      else {
        reply = { turnId, text: transcript };
        say(transcript);
      }
    } else if (event.type === "delegation.created") {
      const { id, content, user_bidi_turn_id: turnId } = event.item;
      const heard = content.map((part) => part.text).join(" ");
      const text = newWords(transcriptByTurn.get(turnId) ?? "", heard);
      transcriptByTurn.set(turnId, heard);
      if (text) output.enqueue({ type: "request", id, turnId, text });
    } else if (event.type === "turn.done") {
      const { id: turnId, role, transcript, start_ms, end_ms } = event.turn;
      const text = transcript.trim();
      if (role === "assistant" && (reply?.turnId ?? turnId) === turnId) reply = undefined;
      if (!text) return;
      if (role === "user") {
        personTurn = { endMs: end_ms };
        output.enqueue({ type: "turn", role: "person", turnId, text });
      } else {
        timeReply(start_ms);
        output.enqueue({ type: "turn", role: "voice", text });
      }
    } else getLogger().warn("live voice provider error", { code: event.error.code });
  }

  const closed = new Promise<void>((resolve) => {
    socket.once("close", () => {
      clearTimeout(confirmation);
      signal.removeEventListener("abort", end);
      finish("unavailable");
      resolve();
    });
  });
  const opened = new Promise<void>((resolve) => socket.once("open", resolve));
  socket.on("error", () => undefined);
  socket.on("unexpected-response", (_, response) => {
    refusal = response.statusCode;
    socket.terminate();
  });
  socket.on("message", (data) => {
    const frame = String(data);
    if (AUDIO_FRAME.test(frame)) return;
    const event = parseEvent(frame);
    if (event) receive(event);
  });
  signal.addEventListener("abort", end);

  await Promise.race([opened, closed]);
  signal.throwIfAborted();
  if (socket.readyState !== WebSocket.OPEN) throw new LiveVoiceError(refusal);

  return {
    sdpAnswer,
    events: events.values({ preventCancel: true }),
    async answer(requestId, text) {
      if (ended) return;
      timeReply(undefined);
      const content = [{ type: "input_text", text }];
      socket.send(
        JSON.stringify({
          type: "delegation.context.append",
          delegation_item_id: requestId,
          channel: "speakable",
          content,
        }),
      );
    },
    async close() {
      end();
      await closed;
    },
  };
}

const KNOWN_EVENTS = new Set<unknown>(eventSchema.options.map(({ shape }) => shape.type.value));

function parseEvent(frame: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(frame);
  } catch {
    return undefined;
  }
  const event = eventSchema.safeParse(raw);
  if (event.success) return event.data;
  const type = (raw as { type?: unknown } | null)?.type;
  if (KNOWN_EVENTS.has(type)) getLogger().warn("live voice event not understood", { type });
  return undefined;
}
