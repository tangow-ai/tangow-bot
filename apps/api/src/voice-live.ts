import { randomUUID } from "node:crypto";
import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream } from "node:stream/web";
import { ORPCError } from "@orpc/server";
import type { AdapterContext, LiveVoiceSession } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import type {
  Actor,
  LiveVoiceCause,
  LiveVoiceInput,
  LiveVoiceRelayInput,
  LiveVoiceStreamEvent,
} from "@tangow/contracts";
import {
  LIVE_VOICE_HEARTBEAT_MS,
  LIVE_VOICE_MAX_DURATION_MS,
  LIVE_VOICE_SIGNAL_TIMEOUT_MS,
} from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { createRepos, IsolationError } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { settleWithTimeout } from "./team-chat-startup.js";
import type { LiveVoice } from "./voice.js";
import { relaysLiveVoice, voiceContext } from "./voice.js";
import type { voiceLoop } from "./voice-loop.js";

const IDLE_MS = 2 * 60_000;
const CLOSE_TIMEOUT_MS = 2_000;
const MAX_UNREAD_MESSAGES = 100;
const MAX_UNREAD_WORDS = 10;
type Reason = Extract<LiveVoiceStreamEvent, { type: "ended" }>["reason"];
type Open = (
  request: { voice: LiveVoice; name: string; sdpOffer: string },
  context: AdapterContext,
) => Promise<LiveVoiceSession>;
type Active = {
  botId: string;
  stop: (reason: Reason) => Promise<void>;
  relay?: { id: string; receive: (message: string) => void };
};

export function createLiveVoiceSessions(prisma: PrismaClient, open: Open) {
  const active = new Map<string, Active>();
  const writes = new Set<Promise<unknown>>();
  let shuttingDown = false;

  function tracked<Args extends unknown[], Result>(write: (...args: Args) => Promise<Result>) {
    return (...args: Args) => {
      const written = write(...args);
      writes.add(written);
      const done = () => writes.delete(written);
      void written.then(done, done);
      return written;
    };
  }

  async function start(
    actor: Actor,
    input: LiveVoiceInput,
    signal: AbortSignal,
    bind: ReturnType<typeof voiceLoop>,
    voice: LiveVoice,
  ) {
    const media = input.sdpOffer.split(/[\r\n]+/).filter((line) => line.startsWith("m="));
    const other = media.map((line) => line.split(" ")[0]).filter((kind) => kind !== "m=audio");
    if (
      media.length === other.length ||
      other.join() !== (relaysLiveVoice(voice.provider) ? "m=application" : "")
    )
      throw new ORPCError("BAD_REQUEST");
    const bot = await createRepos(prisma).getBot(actor, input.botId);
    if (bot.visibility !== "private" || !bot.thread) throw new IsolationError();
    signal.throwIfAborted();
    if (shuttingDown) throw new ORPCError("SERVICE_UNAVAILABLE");

    const threadId = bot.thread.id;
    const liveVoiceSince = new Date();
    const markLive = tracked((liveVoiceUntil: Date | null) =>
      prisma.thread
        .updateMany({ where: { id: threadId }, data: { liveVoiceUntil, liveVoiceSince } })
        .catch((error) => getLogger().warn("live voice state could not be saved", { error })),
    );
    const renewLive = () => markLive(new Date(Date.now() + LIVE_VOICE_SIGNAL_TIMEOUT_MS));

    const controller = new AbortController();
    const { accept, isWorking } = bind(
      actor,
      bot.id,
      bot.thread.id,
      controller.signal,
      failed,
      (working) => {
        if (!controller.signal.aborted) output.enqueue({ type: "working", working });
      },
      (text, repeats) => {
        if (output.desiredSize! <= -MAX_UNREAD_WORDS) return false;
        output.enqueue({ type: "saying", text, repeats: repeats || undefined });
        return true;
      },
      (runId) => {
        if (!controller.signal.aborted) output.enqueue({ type: "reports", runId });
      },
    );
    let session: LiveVoiceSession | undefined;
    let opening: NodeJS.Timeout;
    let idle: NodeJS.Timeout;
    let heartbeat: NodeJS.Timeout;
    let limit: NodeJS.Timeout;
    let output: ReadableStreamDefaultController<LiveVoiceStreamEvent>;
    const entry: Active = { botId: bot.id, stop };

    function abort() {
      void stop("abort");
    }

    async function stop(reason: Reason | "cancel" | "abort", cause?: LiveVoiceCause) {
      if (controller.signal.aborted) return;
      active.delete(actor.userId);
      signal.removeEventListener("abort", abort);
      clearTimeout(idle);
      clearTimeout(heartbeat);
      clearTimeout(limit);
      clearTimeout(opening);
      controller.abort();
      void markLive(null);
      if (reason !== "cancel") {
        if (reason !== "abort") output.enqueue({ type: "ended", reason, cause });
        output.close();
      }
      await session?.close().catch(() => undefined);
    }

    function resetIdle() {
      clearTimeout(idle);
      idle = setTimeout(() => (isWorking() ? resetIdle() : void stop("idle")), IDLE_MS);
    }

    function beat() {
      if (isWorking()) resetIdle();
      output.enqueue({ type: "heartbeat" });
      void renewLive();
      heartbeat = setTimeout(beat, LIVE_VOICE_HEARTBEAT_MS);
    }

    async function run() {
      try {
        const request = { voice, name: bot.name, sdpOffer: input.sdpOffer };
        session = await open(request, voiceContext(actor, controller.signal));
      } catch (error) {
        return unopened(error);
      }
      if (controller.signal.aborted) return await session.close();
      clearTimeout(opening);
      const { relay } = session;
      if (relay) {
        entry.relay = { id: randomUUID(), receive: (message) => relay.receive(message) };
        void copy(relay.toApp).catch(failed);
      }
      output.enqueue({ type: "ready", sdpAnswer: session.sdpAnswer, relayId: entry.relay?.id });
      heartbeat = setTimeout(beat, LIVE_VOICE_HEARTBEAT_MS);
      void renewLive();
      resetIdle();
      for await (const event of session.events) {
        if (controller.signal.aborted || event.type === "ended") break;
        if (event.type === "speech") output.enqueue({ type: "heard" });
        if (event.type === "speech" || event.type === "turn") resetIdle();
        await accept(event, session);
      }
    }

    async function copy(messages: AsyncIterable<string>) {
      for await (const message of messages) {
        if (output.desiredSize! <= -MAX_UNREAD_MESSAGES) return failed();
        output.enqueue({ type: "relay", message });
      }
    }

    function failed() {
      return stop("failure");
    }

    function unopened(error?: unknown) {
      if (controller.signal.aborted) return;
      const { status, kind } = error instanceof LiveVoiceError ? error : new LiveVoiceError();
      getLogger().warn("live voice could not open", { status, cause: kind });
      return stop("failure", kind);
    }

    return new ReadableStream<LiveVoiceStreamEvent>({
      start(stream) {
        output = stream;
        void active.get(actor.userId)?.stop("replaced");
        active.set(actor.userId, entry);
        signal.addEventListener("abort", abort);
        limit = setTimeout(() => void stop("limit"), LIVE_VOICE_MAX_DURATION_MS);
        opening = setTimeout(unopened, LIVE_VOICE_SIGNAL_TIMEOUT_MS);
        void run().then(failed, failed);
      },
      cancel: () => stop("cancel"),
    });
  }

  function relay(userId: string, { relayId, messages }: LiveVoiceRelayInput) {
    const session = active.get(userId)?.relay;
    if (!session || session.id !== relayId) throw new ORPCError("NOT_FOUND");
    for (const message of messages) session.receive(message);
  }

  function endForBot(botId: string) {
    for (const session of active.values())
      if (session.botId === botId) void session.stop("failure");
  }

  async function shutdown() {
    shuttingDown = true;
    const closing = [...active.values()].map(({ stop }) => stop("failure"));
    await settleWithTimeout(Promise.all(closing), CLOSE_TIMEOUT_MS);
    await Promise.allSettled(writes);
  }

  return { start, relay, tracked, endForBot, shutdown };
}
