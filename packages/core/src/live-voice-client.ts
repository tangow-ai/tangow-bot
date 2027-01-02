import type { LiveVoiceCause, LiveVoiceStreamEvent } from "@tangow/contracts";
import { LIVE_VOICE_RELAY_MAX_BYTES } from "./live-voice.js";

/**
 * Why the voice ended. A cause and `noMicrophone` mean that it never opened. `blocked` also covers a
 * microphone turned off later; `lost` a cut once it was open, or another session in its place.
 */
export type LiveVoiceEnd = LiveVoiceCause | "blocked" | "noMicrophone" | "idle" | "limit" | "lost";

export type LiveVoiceFailure = Exclude<LiveVoiceEnd, "lost" | "idle" | "limit">;

export function liveVoiceFailureOf(end: LiveVoiceEnd): LiveVoiceFailure | undefined {
  return end === "lost" || end === "idle" || end === "limit" ? undefined : end;
}

const ENVELOPE_BYTES = 1024;

/**
 * Carries the provider's untrusted messages to the server and back, for a service that takes one
 * connection. Never parse or log one. `upload` takes them to the server, `send` to the channel.
 */
export function createLiveVoiceRelay({
  upload,
  send,
  lost,
}: {
  upload: (relayId: string, messages: string[]) => Promise<unknown>;
  send: (message: string) => void;
  lost: () => void;
}) {
  const waiting: string[] = [];
  let relayId = "";
  let sent = Promise.resolve();

  async function flush() {
    if (!waiting.length) return;
    await upload(relayId, takeBatch(waiting));
  }

  return {
    start(id: string) {
      relayId = id;
    },
    send,
    receive(message: string) {
      waiting.push(message);
      sent = sent.then(flush);
      sent.catch(lost);
    },
    /** The channel closed: the voice is over once what it said has left. */
    closed: () => void sent.then(lost, lost),
  };
}

function takeBatch(waiting: string[]) {
  let bytes = ENVELOPE_BYTES;
  const end = waiting.findIndex((message, index) => {
    bytes += new TextEncoder().encode(JSON.stringify(message)).byteLength + 1;
    return index > 0 && bytes > LIVE_VOICE_RELAY_MAX_BYTES;
  });
  return waiting.splice(0, end < 0 ? waiting.length : end);
}

/**
 * Reads the server's stream of one voice, and tells why it is over. `end` runs before the stream
 * closes: closing can wait or fail, and the microphone must not stay open meanwhile.
 */
export async function followLiveVoice({
  events,
  connected,
  relay,
  heartbeat,
  heard,
  working,
  saying,
  reports,
  answer,
  end,
}: {
  events: AsyncIterable<LiveVoiceStreamEvent>;
  /** Whether the voice is open by now: a failure then cuts it, with no cause to tell. */
  connected: () => boolean;
  relay?: { start: (relayId: string) => void; send: (message: string) => void };
  heartbeat: () => void;
  heard: () => void;
  working: (working: boolean) => void;
  /** What the voice has said so far in its turn. See `saying` in the stream's schema. */
  saying?: (text: string, repeats: boolean) => void;
  reports?: (runId: string) => void;
  answer: (sdpAnswer: string) => Promise<void>;
  end: (why: LiveVoiceEnd) => void;
}) {
  const failed = (cause: LiveVoiceCause = "unavailable") => (connected() ? "lost" : cause);
  for await (const event of events) {
    if (event.type === "ended") {
      const { reason, cause } = event;
      if (reason === "replaced") return end("lost");
      return end(reason === "failure" ? failed(cause) : reason);
    }
    heartbeat();
    if (event.type === "relay") relay?.send(event.message);
    if (event.type === "heard") heard();
    if (event.type === "working") working(event.working);
    if (event.type === "saying") saying?.(event.text, event.repeats ?? false);
    if (event.type === "reports") reports?.(event.runId);
    if (event.type !== "ready") continue;
    if (Boolean(event.relayId) !== Boolean(relay)) break;
    if (event.relayId) relay?.start(event.relayId);
    await answer(event.sdpAnswer);
  }
  end(failed());
}
