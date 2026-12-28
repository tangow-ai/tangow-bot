import { randomInt, randomUUID } from "node:crypto";
import type { SessionEntryDraft } from "@tangow/adapter-kit";
import { nextSessionEntry, runContinueJob } from "@tangow/adapter-kit";
import { formatCompactionTranscript } from "@tangow/adapters";
import type { SessionEntry } from "@tangow/contracts";
import { EntryId, SessionId } from "@tangow/contracts";
import { buildBotMessageWakePrompt, projectInferenceTurns } from "@tangow/core";
import type { Prisma } from "@tangow/db";
import { activeMemories, appendSessionEntryInTransaction } from "@tangow/db";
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

export function memorySeed(input: Conversation) {
  const rows =
    input.memories ?? (input.memory ? [{ scope: "space" as const, text: input.memory }] : []);
  return rows.map(({ scope, text, date, space, bot }, index) => ({
    id: randomInt(36 ** 8)
      .toString(36)
      .padStart(8, "0"),
    scope,
    bot,
    space,
    text,
    createdAt: new Date(Date.parse(date ?? "2026-01-01") + index),
  }));
}

/** Seed a fresh thread without running any of the earlier turns. */
export async function replayConversation(
  { prisma, jobs }: EvalApp,
  { botId, userId, spaceId }: EvalActor,
  input: Conversation,
  seed = memorySeed(input),
) {
  const thread = await prisma.thread.findUniqueOrThrow({ where: { botId } });
  const { history, last } = drafts(input, botId, SessionId.parse(thread.sessionId));
  const result = await prisma.$transaction(async (tx) => {
    // A new eval account starts with space and bot template documents. Start both
    // targets with exactly the fixture memory so templates never count as writes.
    await tx.memoryDocument.deleteMany({
      where: { userId, spaceId, OR: [{ botId }, { scope: "user" }] },
    });
    const spaces = new Map<string, string>();
    if (input.multiSpace) {
      const { organizationId } = await tx.space.update({
        where: { id: spaceId },
        data: { name: "Personal" },
      });
      for (const name of ["Studio", "Garden"]) {
        const id = randomUUID();
        await tx.space.create({ data: { id, organizationId, name } });
        await tx.spaceMember.create({
          data: { id: randomUUID(), userId, spaceId: id, organizationId, createdAt: new Date() },
        });
        spaces.set(name, id);
      }
    }
    const bots = new Map<string, string>();
    for (const { bot: name, space } of seed) {
      if (!name || bots.has(name)) continue;
      const location = { userId, spaceId: space ? spaces.get(space)! : spaceId };
      const other = await tx.bot.create({ data: { ...location, name, color: "blue" } });
      await tx.thread.create({ data: { ...location, botId: other.id } });
      bots.set(name, other.id);
    }
    if (seed.length)
      await tx.memory.createMany({
        data: seed.map(({ scope, space, bot, ...row }) => ({
          ...row,
          ...activeMemories(
            { userId, spaceId: space ? spaces.get(space)! : spaceId },
            scope === "bot" ? { scope, botId: bot ? bots.get(bot)! : botId } : { scope },
          ),
        })),
      });
    if (input.multiSpace || input.past || bots.size)
      await tx.user.update({ where: { id: userId }, data: { primaryBotId: botId } });
    if (input.past) {
      const threads = Object.entries(input.past);
      for (const [offset, [name, exchanges]] of threads.entries()) {
        const other = await tx.bot.create({ data: { userId, spaceId, name, color: "blue" } });
        const past = await tx.thread.create({ data: { userId, spaceId, botId: other.id } });
        const previous = drafts(
          { history: exchanges, turn: "" },
          other.id,
          SessionId.parse(past.sessionId),
        );
        // A past thread has no live subscribers. Seed its validated chain in one batch
        // instead of rewriting a growing feed event hundreds of times.
        const entries: SessionEntry[] = [];
        for (const [index, draft] of previous.history.entries()) {
          const ts = new Date(Date.UTC(2023, 0, index + 1, offset)).toISOString();
          entries.push(nextSessionEntry({ ...draft, ts }, index, entries.at(-1) ?? null));
        }
        await tx.sessionEntry.createMany({
          data: entries.map(({ ts, payload, ...entry }) => ({
            ...entry,
            createdAt: new Date(ts),
            payload: payload as Prisma.InputJsonValue,
          })),
        });
        await tx.conversationSession.update({
          where: { id: past.sessionId },
          data: { nextEntrySeq: entries.length, headEntryId: entries.at(-1)?.id },
        });
      }
    }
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
