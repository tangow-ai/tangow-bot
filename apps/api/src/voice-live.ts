import type { ReadableStreamDefaultController } from "node:stream/web";
import { ReadableStream } from "node:stream/web";
import { ORPCError } from "@orpc/server";
import type { AdapterContext, LiveVoiceSession } from "@tangow/adapter-kit";
import type { Actor, LiveVoiceInput, LiveVoiceStreamEvent } from "@tangow/contracts";
import { LiveVoiceInputSchema } from "@tangow/contracts";
import { LIVE_VOICE_HEARTBEAT_MS, LIVE_VOICE_MAX_DURATION_MS } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { createRepos, IsolationError } from "@tangow/db";
import { voiceContext } from "./voice.js";

const IDLE_MS = 2 * 60_000;
type Reason = Extract<LiveVoiceStreamEvent, { type: "ended" }>["reason"];
type Open = (input: LiveVoiceInput, context: AdapterContext) => Promise<LiveVoiceSession>;

export function createLiveVoiceSessions(prisma: PrismaClient, open: Open) {
  const active = new Map<string, (reason: Reason) => Promise<void>>();
  let shuttingDown = false;

  async function start(actor: Actor, raw: unknown, signal: AbortSignal, isWorking = () => false) {
    const parsed = LiveVoiceInputSchema.safeParse(raw);
    if (!parsed.success) throw new ORPCError("BAD_REQUEST");
    const input = parsed.data;
    const media = input.sdpOffer.split(/[\r\n]+/).filter((line) => line.startsWith("m="));
    if (!media.length || media.some((line) => !line.startsWith("m=audio ")))
      throw new ORPCError("BAD_REQUEST");
    const bot = await createRepos(prisma).getBot(actor, input.botId);
    if (bot.visibility !== "private") throw new IsolationError();
    signal.throwIfAborted();
    if (shuttingDown) throw new ORPCError("SERVICE_UNAVAILABLE");

    const controller = new AbortController();
    let session: LiveVoiceSession | undefined;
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
      controller.abort();
      if (reason !== "cancel") {
        if (reason !== "abort") output.enqueue({ type: "ended", reason });
        output.close();
      }
      await session?.close().catch(() => undefined);
    }

    function checkIdle() {
      if (!isWorking()) return void stop("idle");
      idle = setTimeout(checkIdle, LIVE_VOICE_HEARTBEAT_MS);
    }

    function beat() {
      output.enqueue({ type: "heartbeat" });
      heartbeat = setTimeout(beat, LIVE_VOICE_HEARTBEAT_MS);
    }

    async function run() {
      session = await open(input, voiceContext(actor, controller.signal));
      if (controller.signal.aborted) return await session.close();
      output.enqueue({ type: "ready", sdpAnswer: session.sdpAnswer });
      heartbeat = setTimeout(beat, LIVE_VOICE_HEARTBEAT_MS);
      idle = setTimeout(checkIdle, IDLE_MS);
      for await (const event of session.events) {
        if (controller.signal.aborted || event.type === "ended") break;
        if (event.type === "speech") {
          clearTimeout(idle);
          idle = setTimeout(checkIdle, IDLE_MS);
        }
      }
    }

    function failed() {
      return stop("failure");
    }

    return new ReadableStream<LiveVoiceStreamEvent>({
      start(stream) {
        output = stream;
        void active.get(actor.userId)?.("replaced");
        active.set(actor.userId, stop);
        signal.addEventListener("abort", abort);
        limit = setTimeout(() => void stop("limit"), LIVE_VOICE_MAX_DURATION_MS);
        void run().then(failed, failed);
      },
      cancel: () => stop("cancel"),
    });
  }

  async function shutdown() {
    shuttingDown = true;
    await Promise.all([...active.values()].map((stop) => stop("failure")));
  }

  return { start, shutdown };
}
