import { randomUUID } from "node:crypto";
import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import type { Actor, MessageBlock } from "@tangow/contracts";
import { draftSentTo, isSecretAskBlock, liveVoiceReply, speakable } from "@tangow/core";
import { hiddenPeerRunIds, latestRunAsk, runMessages, threadEventSeq } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { RouterDeps, sendVoiceMessage } from "./router.js";

const failure = "The bot could not finish. Details are in the thread.";
const waiting = "The bot is waiting for you on the screen.";

function screen(text: string, action: string) {
  const end = `${action} on the screen.`;
  const detail = speakable(text)
    .slice(0, 1500 - end.length - 2)
    .trim();
  if (!detail) return end;
  return detail + (/[.!?]$/.test(detail) ? " " : ". ") + end;
}

function referral(card?: Extract<MessageBlock, { kind: "ask" }>) {
  if (!card) return waiting;
  if (isSecretAskBlock(card)) {
    const fields = { password: "password", otp: "verification code", api_key: "API key" };
    const field = card.purpose ? fields[card.purpose] : "secret";
    return screen(
      card.credential ? "" : card.text,
      `Enter the ${field}${card.credential ? ` for ${card.credential.name}` : ""}`,
    );
  }
  if (card.draft) {
    const { subject, app } = card.draft;
    return screen(
      `Send ${subject || `the ${app.name} message`} to ${draftSentTo(card.draft)}`,
      "Review",
    );
  }
  const target = card.routine?.name ?? card.channel?.name ?? card.spawnBot?.name;
  if (target) return screen(`${card.text} ${target}`, "Review");
  return screen(
    card.questions?.map((q) => q.question).join(" ") || card.text,
    card.approvalEffectId ? "Review" : "Answer",
  );
}

type Request = { seq: number; answer: (text: string) => Promise<void> };
type Tracked = { working: boolean; requests: Request[] };

export function voiceLoop(deps: RouterDeps, send: typeof sendVoiceMessage) {
  const { prisma, events } = deps;
  return (
    actor: Actor,
    botId: string,
    threadId: string,
    signal: AbortSignal,
    failed: () => Promise<void>,
  ) => {
    const id = randomUUID();
    let permit = false;
    const runs = new Map<string, Tracked>();
    let sending = false;

    function track(runId: string, request: Request) {
      const current = runs.get(runId);
      if (current) {
        current.requests.push(request);
        current.requests.sort((a, b) => a.seq - b.seq);
        return;
      }
      const tracked = { working: true, requests: [request] };
      runs.set(runId, tracked);
      void watch(runId, tracked)
        .catch(failed)
        .finally(() => runs.delete(runId));
    }

    async function watch(runId: string, tracked: Tracked) {
      const cursor = await threadEventSeq(prisma, threadId);
      let shown: string | undefined;
      async function refresh() {
        const run = await prisma.run.findUniqueOrThrow({
          where: { id: runId },
          select: { status: true },
        });
        if (signal.aborted) return true;
        if (["completed", "failed", "cancelled"].includes(run.status)) {
          const moved = await prisma.steeringMessage.findMany({
            where: {
              botId,
              runId: { not: runId },
              message: {
                session: { threadId, kind: "thread" },
                seq: { in: tracked.requests.map((r) => r.seq) },
              },
            },
            select: { runId: true, message: { select: { seq: true } } },
          });
          if (signal.aborted) return true;
          let original: Request | undefined;
          for (const request of tracked.requests) {
            const next = moved.find((row) => row.message.seq === request.seq)?.runId;
            if (next) track(next, request);
            else original ??= request;
          }
          if (!original) return true;
          const { answer } = original;
          if (run.status !== "completed") {
            await answer(run.status === "cancelled" ? "The run was stopped." : failure);
            return true;
          }
          const messages = await runMessages(prisma, runId);
          const hidden = (await hiddenPeerRunIds(prisma, [runId])).has(runId);
          let text = "";
          for (const message of messages.reverse()) {
            if ((message.midTurn || hidden) && !message.toPerson) continue;
            text = liveVoiceReply(message.blocks.filter((block) => block.kind !== "meta"));
            if (text) break;
          }
          await answer(text || "The result is in the thread.");
          return true;
        }
        tracked.working = run.status !== "waiting_input" && run.status !== "waiting_takeover";
        const oldest = tracked.requests[0];
        if (!oldest || tracked.working) return false;
        if (run.status === "waiting_takeover") {
          const event = await prisma.event.findFirst({
            where: { threadId, runId, type: "computer.takeover.requested" },
            orderBy: { seq: "desc" },
          });
          if (event && shown !== event.id) {
            shown = event.id;
            const payload = event.payload;
            const reason =
              payload &&
              typeof payload === "object" &&
              "reason" in payload &&
              typeof payload.reason === "string"
                ? payload.reason
                : "";
            await oldest.answer(screen(reason, "Take over"));
          }
        } else {
          const card = await latestRunAsk(prisma, runId);
          const key = card?.entryId ?? "waiting";
          if (shown !== key) {
            shown = key;
            await oldest.answer(referral(card?.block));
          }
        }
        return false;
      }
      if (await refresh()) return;
      for await (const event of events.follow(threadId, cursor, signal)) {
        if (
          (event.type === "session.entry.appended" ||
            event.type === "computer.takeover.requested" ||
            event.type === "thread.ask" ||
            event.type === "run.completed" ||
            event.type === "run.failed" ||
            event.type === "run.cancelled") &&
          (await refresh())
        )
          return;
      }
    }

    async function accept(event: LiveVoiceEvent, session: LiveVoiceSession) {
      if (event.type === "speech") permit = true;
      if (event.type !== "request" || !permit || signal.aborted) return;
      permit = false;
      const answer = async (text: string) => {
        if (!signal.aborted) await session.answer(event.id, text);
      };
      sending = true;
      let sent: Awaited<ReturnType<typeof send>>;
      try {
        sent = await send(deps, actor, {
          botId,
          text: event.text,
          clientNonce: `voice:${id}:${event.id}`,
        });
      } catch (error) {
        getLogger().error("live voice send", error);
        return answer("The message was not sent.");
      } finally {
        sending = false;
      }
      if (signal.aborted) return;
      const { runId } = sent;
      if ("waiting" in sent) {
        const card = await latestRunAsk(prisma, sent.runId);
        await answer(referral(card?.block));
      } else if (runId) track(runId, { seq: sent.seq, answer });
    }
    return {
      accept,
      isWorking: () => sending || Array.from(runs.values()).some((run) => run.working),
    };
  };
}
