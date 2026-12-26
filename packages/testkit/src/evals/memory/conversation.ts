import { randomUUID } from "node:crypto";
import type { SessionEntryDraft } from "@tangow/adapter-kit";
import { ABOUT_YOU, nextSessionEntry, runContinueJob } from "@tangow/adapter-kit";
import { formatCompactionTranscript } from "@tangow/adapters";
import type { SessionEntry } from "@tangow/contracts";
import { EntryId, SessionId } from "@tangow/contracts";
import { buildBotMessageWakePrompt, projectInferenceTurns } from "@tangow/core";
import { appendSessionEntryInTransaction } from "@tangow/db";
import type { EvalActor, EvalApp } from "../runner.js";
import type { Conversation } from "./cases.js";

const peer = { id: "peer", name: "Devis" };
const blocks = (text: string) => [{ kind: "text" as const, text }];

function drafts(input: Conversation, botId: string, sessionId: SessionId) {
  const history: SessionEntryDraft[] = [];
  const user = (text: string, replyTo?: EntryId) => ({
    type: "user.message" as const,
    sessionId,
    feedBotId: botId,
    payload: {
      source: "app" as const,
      blocks: blocks(text),
      replyTo: replyTo ? { entryId: replyTo } : undefined,
    },
  });
  for (const [question, answer] of input.history) {
    history.push(user(question), {
      type: "bot.text",
      id: EntryId.parse(randomUUID()),
      sessionId,
      botId,
      payload: { blocks: blocks(answer) },
    });
  }
  const { turn } = input;
  // A reaction only enters history. The next ordinary message wakes the bot.
  if (typeof turn === "string") return { history, last: user(turn) };
  if ("reaction" in turn) {
    history.push(user(turn.reaction, history.at(-1)!.id));
    return { history, last: user(turn.followUp) };
  }
  const last = {
    type: "bot.message.received" as const,
    sessionId,
    feedBotId: botId,
    payload: {
      from: { kind: "bot" as const, botId: peer.id, name: peer.name },
      text: turn.peer,
      intent: "fyi" as const,
      hop: 1,
      exchangeId: EntryId.parse(randomUUID()),
    },
  };
  if (turn.confirmation) {
    history.push(last);
    return { history, last: user(turn.confirmation) };
  }
  return { history, last };
}

export function extractionTranscript(input: Conversation) {
  const { history, last } = drafts(input, "bot", SessionId.parse("session"));
  const entries: SessionEntry[] = [];
  for (const draft of [...history, last])
    entries.push(nextSessionEntry(draft, entries.length, entries.at(-1) ?? null));
  return formatCompactionTranscript(
    projectInferenceTurns(entries, { selfBotId: "bot", runHistory: {} }),
    entries,
  );
}

/** Seed a fresh thread without running any of the earlier turns. */
export async function replayConversation(
  { prisma, jobs }: EvalApp,
  { botId, userId, spaceId }: EvalActor,
  input: Conversation,
) {
  const thread = await prisma.thread.findUniqueOrThrow({ where: { botId } });
  const { history, last } = drafts(input, botId, SessionId.parse(thread.sessionId));
  const result = await prisma.$transaction(async (tx) => {
    // A new eval account starts with space and bot template documents. Start both
    // targets with exactly the fixture memory so templates never count as writes.
    await tx.memoryDocument.deleteMany({
      where: { userId, spaceId, OR: [{ botId }, { scope: "user" }] },
    });
    if (input.memory)
      await tx.memoryDocument.create({
        data: { userId, spaceId, scope: "user", path: "MEMORY.md", content: input.memory },
      });
    for (const entry of history) await appendSessionEntryInTransaction(tx, entry);
    if (last.type === "user.message") return { text: last.payload.blocks[0]!.text };

    // An unsolicited FYI wakes the receiving bot without manufacturing a user turn.
    const received = await appendSessionEntryInTransaction(tx, last);
    const scope = { botId, userId, spaceId, threadId: thread.id, status: "queued" };
    const prompt = buildBotMessageWakePrompt({
      from: peer,
      text: last.payload.text,
      intent: last.payload.intent,
    });
    const task = await tx.task.create({ data: { ...scope, prompt } });
    const run = await tx.run.create({
      data: { ...scope, taskId: task.id, trigger: "bot_message", sourceMessageId: received.id },
    });
    return { runId: run.id };
  });
  if (result.runId) await jobs.enqueue(runContinueJob(result.runId));
  return result;
}

/** Remove the fixture once, so an appended duplicate still counts as a write. */
export function memorySnapshot(
  documents: { scope: string; botId: string | null; path: string; content: string }[],
  botId: string,
  replay?: Conversation,
): string {
  return documents
    .flatMap(({ scope, botId: owner, path, content }) => {
      if (scope !== "user" && (scope !== "bot" || owner !== botId)) return [];
      if (!replay) return [content];
      const destination = scope === "user" && path !== ABOUT_YOU.path ? "space" : scope;
      const seed = replay.memory;
      const added =
        scope === "user" && path === "MEMORY.md" && seed && content.startsWith(seed)
          ? content.slice(seed.length)
          : content;
      return added.split("\n").flatMap((line) => {
        const fact = line.replace(/^\s*[-*]\s+/, "").trim();
        return fact ? [`[${destination}] ${fact}`] : [];
      });
    })
    .join("\n");
}
