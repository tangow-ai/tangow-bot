import type { HarnessDeps } from "@tangow/adapters";
import { recallForUser, remoteMemoryBots } from "@tangow/adapters";
import type { Actor, EntryId, MessageBlock, ThreadEntry, ThreadEntryOf } from "@tangow/contracts";
import { routineShownText, secretRedactor } from "@tangow/core";
import { ENTRY_ON_CHAIN } from "@tangow/db";
import type { z } from "zod";
import { webhookEventTitle } from "../webhook-inbound.js";
import type { answer, TOOLS } from "./schemas.js";
import type { Client } from "./tools.js";

export type MemoryAccess = HarnessDeps & { secrets: string[] };
export interface ToolContext {
  actor: Actor;
  memory: MemoryAccess;
  signal: AbortSignal;
  connect: (actor: Actor, signal: AbortSignal) => Client;
}

/** Only messages deliberately written for the caller may leave the server. */
export class ToolError extends Error {}

export async function primaryBot({ memory, actor }: ToolContext) {
  const { primaryBotId } = await memory.prisma.user.findUniqueOrThrow({
    where: { id: actor.userId },
    select: { primaryBotId: true },
  });
  if (!primaryBotId)
    throw new ToolError(
      "The person has no main bot yet. They must choose or create it in Tangow first.",
    );
  return primaryBotId;
}

export async function knownSecrets({ memory, actor }: ToolContext) {
  const rows = await memory.prisma.agentSecret.findMany({
    where: { space: { deletingAt: null, memberships: { some: { userId: actor.userId } } } },
    select: { secret: { select: { id: true, ciphertext: true } } },
  });
  return [
    ...memory.secrets,
    ...rows.map(({ secret }) => memory.secretStore.load(secret.ciphertext, secret.id)),
  ];
}

export async function askMemory(
  context: ToolContext,
  question: string,
): Promise<z.output<typeof answer>> {
  const botId = await primaryBot(context);
  const result = await recallForUser(
    context.memory,
    context.actor.userId,
    botId,
    question,
    await knownSecrets(context),
    context.signal,
  );
  if ("error" in result) throw new ToolError(result.error);
  return result;
}

export async function readMessages(
  context: ToolContext,
  { bot, before, limit }: z.output<typeof TOOLS.read_messages.input>,
) {
  const { memory, actor, signal, connect } = context;
  const clean = secretRedactor(await knownSecrets(context));
  const filter = { OR: [{ id: bot }, { name: bot }] };
  const bots = await remoteMemoryBots(memory, actor.userId, filter);
  const byId = bots.find((candidate) => candidate.id === bot);
  const label = (item: (typeof bots)[number]) => `${item.id} (${clean(item.spaceName)})`;
  if (!byId && bots.length > 1)
    throw new ToolError(`Several bots have this name. Use an id: ${bots.map(label).join(", ")}.`);
  const chosen = byId ?? bots[0];
  if (!chosen) {
    const userId = actor.userId;
    const restricted = await memory.prisma.bot.findFirst({
      where: {
        ...filter,
        userId,
        archivedAt: null,
        space: { deletingAt: null, memberships: { some: { userId } } },
      },
      select: { id: true },
    });
    if (restricted)
      throw new ToolError(
        "This bot uses a local or unavailable model, so its messages cannot be read here.",
      );
    const available = await remoteMemoryBots(memory, userId, {});
    throw new ToolError(
      `No bot with this name. Bots you can read: ${available.map((item) => `${clean(item.name)} — ${label(item)}`).join(", ") || "none"}.`,
    );
  }
  const client = connect({ ...actor, spaceId: chosen.spaceId }, signal);
  const botId = chosen.id;
  if (before) {
    const cursor = await memory.prisma.$queryRaw<
      { id: string }[]
    >`SELECT e.id FROM session_entries e
      JOIN threads t ON t."sessionId"=e."sessionId"
      WHERE e.id=${before} AND t."botId"=${botId} AND t."userId"=${actor.userId} AND ${ENTRY_ON_CHAIN}`;
    if (!cursor.length)
      throw new ToolError(
        "Unknown cursor. Pass the olderCursor of the previous result, or omit before.",
      );
  }
  let page = await client.threads.messages({ botId, before: before as EntryId | undefined });
  let messages = messagesOf(page.entries, clean);
  // A run's tool steps can fill several pages before the first visible message.
  for (let pages = 1; messages.length < limit && page.olderCursor && pages < 10; pages++) {
    signal.throwIfAborted();
    const older = await client.threads.messages({ botId, before: page.olderCursor });
    page = { ...older, entries: [...older.entries, ...page.entries] };
    messages = messagesOf(page.entries, clean);
  }
  const shown = messages.slice(-limit);
  return {
    bot: { id: botId, name: clean(chosen.name) },
    messages: shown,
    olderCursor: messages.length > shown.length ? shown[0]!.id : page.olderCursor,
  };
}

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;
function messagesOf(entries: readonly ThreadEntry[], clean: (value: string) => string) {
  const written: { entry: ThreadEntry; lastSeq: number; blocks: MessageBlock[] }[] = [];
  for (const entry of entries) {
    const blocks = writtenBlocks(entry);
    if (blocks.length === 0) continue;
    const last = written.at(-1);
    // A run's message is stored as one entry per block, written together.
    if (
      last?.lastSeq === entry.seq - 1 &&
      entry.runId &&
      last.entry.runId === entry.runId &&
      last.entry.type !== "user.message" &&
      entry.type !== "user.message"
    ) {
      last.blocks.push(...blocks);
      last.lastSeq = entry.seq;
    } else {
      written.push({ entry, lastSeq: entry.seq, blocks: [...blocks] });
    }
  }
  return written.flatMap(({ entry, blocks }) => {
    const full = clean(blocks.map(textOf).filter(Boolean).join("\n\n")).trim();
    const attachments = blocks.flatMap((block) =>
      block.kind === "file" || block.kind === "image" ? [clean(block.name)] : [],
    );
    if (!full && attachments.length === 0) return [];
    return {
      id: entry.id,
      ...(entry.type === "user.message" && entry.payload.agent
        ? { from: "agent", name: clean(entry.payload.agent.name) }
        : { from: authorOf(entry) }),
      text: full,
      ...(attachments.length > 0 ? { attachments } : {}),
      at: entry.ts,
    };
  });
}

function authorOf(entry: ThreadEntry) {
  if (entry.type === "user.message") return "user";
  return entry.type === "bot.text" && entry.payload.voice ? "voice" : "bot";
}

const OLD_ROUTINE_DELIVERY =
  /^Run routine "[\s\S]*\nInbound (webhook payload|GitHub event metadata|messaging event):\n/;

function writtenBlocks(entry: ThreadEntry): MessageBlock[] {
  switch (entry.type) {
    case "user.message": {
      const { source, blocks } = entry.payload;
      if (entry.payload.agent) return blocks;
      if (source === "parent") return [];
      const first = blocks.find((block) => block.kind === "text");
      // Older deliveries kept an app source, or followed their routine's prompt.
      if (first && (webhookEventTitle(first.text) || OLD_ROUTINE_DELIVERY.test(first.text)))
        return [];
      return blocks;
    }
    case "effect.requested":
      return entry.payload.card ? [entry.payload.card] : [];
    case "assistant.text":
    case "bot.text":
      return entry.payload.blocks;
    case "assistant.ask":
    case "assistant.choice":
      return [entry.payload.block];
    case "routine.finished":
      return routineBlocks(entry);
    default:
      return [];
  }
}

function routineBlocks({ payload }: ThreadEntryOf<"routine.finished">): MessageBlock[] {
  const text = routineShownText(payload);
  return text ? [{ kind: "text", text }] : [];
}

function textOf(block: MessageBlock): string {
  switch (block.kind) {
    case "text":
      return block.text;
    case "card":
      return block.lines.map(({ k, v }) => `${k}: ${v}`).join("\n");
    case "ask":
      return askText(block);
    case "choice":
      return block.question;
    default:
      return "";
  }
}

function askText(block: AskBlock): string {
  const { questions = [] } = block;
  if (questions.length < 2) return questions[0]?.question ?? block.text;
  return questions
    .map(({ question, options = [] }) =>
      options.length > 0
        ? `${question} (${options.map(({ label }) => label).join(", ")})`
        : question,
    )
    .join("\n");
}
