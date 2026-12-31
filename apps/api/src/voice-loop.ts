import { randomUUID } from "node:crypto";
import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import type { Actor, MessageBlock } from "@tangow/contracts";
import { draftSentTo, isSecretAskBlock, liveVoiceReply } from "@tangow/core";
import { hiddenPeerRunIds, latestRunAsk, runMessages, threadEventSeq } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { RouterDeps, sendVoiceMessage } from "./router.js";

const failure = "The bot could not finish. Details are in the thread.";

function referral(card: Extract<MessageBlock, { kind: "ask" }>) {
  if (isSecretAskBlock(card)) {
    const fields = { password: "password", otp: "verification code", api_key: "API key" };
    const field = card.purpose ? fields[card.purpose] : "secret";
    const target = card.credential ? ` for ${card.credential.name}` : "";
    return `Enter the ${field}${target} on the screen.`;
  }
  if (card.draft) {
    const { subject, app } = card.draft;
    return `Review sending ${subject || `the ${app.name} message`} to ${draftSentTo(card.draft)} on the screen.`;
  }
  const target = card.routine?.name ?? card.channel?.name ?? card.spawnBot?.name;
  if (target) return `${card.text} Review ${target} on the screen.`;
  const action = card.questions?.map((q) => q.question).join(" ") || card.text;
  return `${action} ${card.approvalEffectId ? "Review" : "Answer"} on the screen.`;
}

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
    const runs = new Map<string, "working" | "waiting">();
    let sending = false;

    async function watch(runId: string, answer: (text: string) => Promise<void>) {
      const cursor = await threadEventSeq(prisma, threadId);
      let shown: string | undefined;
      async function refresh() {
        const run = await prisma.run.findUniqueOrThrow({
          where: { id: runId },
          select: { status: true },
        });
        if (signal.aborted) return true;
        if (run.status === "failed" || run.status === "cancelled") {
          await answer(failure);
          return true;
        }
        if (run.status === "completed") {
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
        runs.set(
          runId,
          run.status === "waiting_input" || run.status === "waiting_takeover"
            ? "waiting"
            : "working",
        );
        if (run.status === "waiting_input") {
          const card = await latestRunAsk(prisma, runId);
          if (card && card.entryId !== shown) {
            shown = card.entryId;
            await answer(referral(card.block));
          }
        }
        return false;
      }
      if (await refresh()) return;
      for await (const event of events.follow(threadId, cursor, signal)) {
        if (event.type === "session.entry.appended" && (await refresh())) return;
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
        if (card) await answer(referral(card.block));
      } else if (runId && !runs.has(runId)) {
        runs.set(runId, "working");
        void watch(runId, answer)
          .catch(failed)
          .finally(() => runs.delete(runId));
      }
    }
    return { accept, isWorking: () => sending || Array.from(runs.values()).includes("working") };
  };
}
