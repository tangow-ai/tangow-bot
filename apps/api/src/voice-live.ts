import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream } from "node:stream/web";
import { ORPCError } from "@orpc/server";
import type { AdapterContext, LiveVoiceSession } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import type { Actor, LiveVoiceInput, LiveVoiceStreamEvent } from "@tangow/contracts";
import {
  LIVE_VOICE_HEARTBEAT_MS,
  LIVE_VOICE_MAX_DURATION_MS,
  LIVE_VOICE_SIGNAL_TIMEOUT_MS,
} from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { createRepos, IsolationError } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { sendVoiceMessage } from "./router.js";
import { settleWithTimeout } from "./team-chat-startup.js";
import { voiceContext } from "./voice.js";
import type { voiceLoop } from "./voice-loop.js";

const IDLE_MS = 2 * 60_000;
const CLOSE_TIMEOUT_MS = 2_000;
type Reason = Extract<LiveVoiceStreamEvent, { type: "ended" }>["reason"];
type Open = (
  request: { name: string; sdpOffer: string },
  context: AdapterContext,
) => Promise<LiveVoiceSession>;

export function createLiveVoiceSessions(prisma: PrismaClient, open: Open) {
  const active = new Map<string, { botId: string; stop: (reason: Reason) => Promise<void> }>();
  const sends = new Set<ReturnType<typeof sendVoiceMessage>>();
  let shuttingDown = false;

  /** A send outlives its session, so shutdown has to wait for it before the database closes. */
  function tracked(send: typeof sendVoiceMessage): typeof sendVoiceMessage {
    return (...args) => {
      const sent = send(...args);
      sends.add(sent);
      const done = () => sends.delete(sent);
      void sent.then(done, done);
      return sent;
    };
  }

  async function start(
    actor: Actor,
    input: LiveVoiceInput,
    signal: AbortSignal,
    bind: ReturnType<typeof voiceLoop>,
  ) {
    const media = input.sdpOffer.split(/[\r\n]+/).filter((line) => line.startsWith("m="));
    if (!media.length || media.some((line) => !line.startsWith("m=audio ")))
      throw new ORPCError("BAD_REQUEST");
    const bot = await createRepos(prisma).getBot(actor, input.botId);
    if (bot.visibility !== "private" || !bot.thread) throw new IsolationError();
    signal.throwIfAborted();
    if (shuttingDown) throw new ORPCError("SERVICE_UNAVAILABLE");

    const controller = new AbortController();
    const { accept, isWorking } = bind(actor, bot.id, bot.thread.id, controller.signal, failed);
    let session: LiveVoiceSession | undefined;
    let opening: NodeJS.Timeout;
    let idle: NodeJS.Timeout;
    let heartbeat: NodeJS.Timeout;
    let limit: NodeJS.Timeout;
    let output: ReadableStreamDefaultController<LiveVoiceStreamEvent>;

    function abort() {
      void stop("abort");
    }

    async function stop(reason: Reason | "cancel" | "abort") {
      if (controller.signal.aborted) return;
      active.delete(actor.userId);
      signal.removeEventListener("abort", abort);
      clearTimeout(idle);
      clearTimeout(heartbeat);
      clearTimeout(limit);
      clearTimeout(opening);
      controller.abort();
      if (reason !== "cancel") {
        if (reason !== "abort") output.enqueue({ type: "ended", reason });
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
      heartbeat = setTimeout(beat, LIVE_VOICE_HEARTBEAT_MS);
    }

    async function run() {
      try {
        const request = { name: bot.name, sdpOffer: input.sdpOffer };
        session = await open(request, voiceContext(actor, controller.signal));
      } catch (error) {
        return unopened(error);
      }
      if (controller.signal.aborted) return await session.close();
      clearTimeout(opening);
      output.enqueue({ type: "ready", sdpAnswer: session.sdpAnswer });
      heartbeat = setTimeout(beat, LIVE_VOICE_HEARTBEAT_MS);
      resetIdle();
      for await (const event of session.events) {
        if (controller.signal.aborted || event.type === "ended") break;
        if (event.type === "speech" || event.type === "turn") resetIdle();
        await accept(event, session);
      }
    }

    function failed() {
      return stop("failure");
    }

    function unopened(error?: unknown) {
      if (controller.signal.aborted) return;
      const status = error instanceof LiveVoiceError ? error.status : undefined;
      getLogger().warn("live voice could not open", { status });
      return failed();
    }

    return new ReadableStream<LiveVoiceStreamEvent>({
      start(stream) {
        output = stream;
        void active.get(actor.userId)?.stop("replaced");
        active.set(actor.userId, { botId: bot.id, stop });
        signal.addEventListener("abort", abort);
        limit = setTimeout(() => void stop("limit"), LIVE_VOICE_MAX_DURATION_MS);
        opening = setTimeout(unopened, LIVE_VOICE_SIGNAL_TIMEOUT_MS);
        void run().then(failed, failed);
      },
      cancel: () => stop("cancel"),
    });
  }

  function endForBot(botId: string) {
    for (const session of active.values())
      if (session.botId === botId) void session.stop("failure");
  }

  async function shutdown() {
    shuttingDown = true;
    const closing = [...active.values()].map(({ stop }) => stop("failure"));
    await settleWithTimeout(Promise.all(closing), CLOSE_TIMEOUT_MS);
    await Promise.allSettled(sends);
  }

  return { start, tracked, endForBot, shutdown };
}
