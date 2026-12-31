import { MemoryConflictError, MemoryEditError } from "@tangow/adapter-kit";
import type { Memory, Prisma, PrismaClient } from "@tangow/db";
import {
  activeMemories,
  activeMemory,
  botMessages,
  ENTRY_ON_CHAIN,
  nightThreads,
  personMessage,
  sharedWithFilter,
  withTransactionRetry,
} from "@tangow/db";
import {
  editableMemory,
  factKey,
  insertFact,
  lockFacts,
  requireMemorySpace,
  saveFact,
} from "./facts.js";
import { writeRevision } from "./revision.js";

type NightEdit = {
  because?: string;
} & (
  | { content: string | string[]; replaces?: string[]; fromNote?: string | string[] }
  | { id?: string; expired?: string; fromNote?: string }
);

class Refused extends Error {}

function takeLines(note: string, take: string | string[]) {
  const lines = note.split("\n");
  const heading = /^(#{1,6})\s/;
  const removed = new Set<number>();
  for (const line of [take].flat()) {
    const index = lines.findIndex((value, i) => value === line && !removed.has(i));
    if (index < 0 || !line.trim()) throw new Refused("Exact content line missing");
    if (heading.test(line)) continue;
    removed.add(index);
  }
  if (!removed.size) throw new Refused("Include a content line");
  let section: string | undefined;
  let newest: Date | undefined;
  const remaining = lines.filter((line, i) => {
    if (/^#{1,2}\s/.test(line)) section = /^## Learned (\d{4}-\d{2}-\d{2})$/.exec(line)?.[1];
    if (!removed.has(i)) return true;
    const prefix = /^\s*(?:[-*+]\s+)?(\d{4}-\d{2}-\d{2})\b/.exec(line)?.[1];
    for (const day of [section, prefix]) {
      if (!day) continue;
      const date = new Date(day);
      if (+date <= Date.now() && date.toISOString().startsWith(day) && (!newest || date > newest))
        newest = date;
    }
    return false;
  });
  // A heading survives only if its section still contains text, including in a subsection.
  let depth = Infinity;
  const content = remaining
    .reverse()
    .filter((line) => {
      const level = heading.exec(line)?.[1]?.length;
      if (level) {
        if (depth === Infinity || level >= depth) return false;
        depth = level;
      } else if (line.trim()) depth = 7;
      return true;
    })
    .reverse()
    .join("\n");
  return { content, newest };
}

async function nightEdit<T>(
  db: PrismaClient,
  ids: string[],
  edit: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  try {
    if (new Set(ids).size !== ids.length) throw new Refused("Repeated id");
    return await withTransactionRetry(() => db.$transaction(edit));
  } catch (error) {
    if (error instanceof MemoryEditError) return { error: error.message, current: error.current };
    if (error instanceof Refused) return { error: error.message };
    throw error;
  }
}

async function changeActive(
  tx: Prisma.TransactionClient,
  row: Memory,
  data: { endedAt: Date } | { replacedById: string },
  current: (id: string) => Promise<Memory>,
) {
  const { count } = await tx.memory.updateMany({
    where: { id: row.id, ...factKey(row, row.text) },
    data,
  });
  if (!count) {
    await current(row.id);
    throw new MemoryEditError();
  }
}

function newestSource(rows: Memory[]) {
  const { createdAt, sourceThreadId, sourceMessageId, seenIn } = rows.reduce((a, b) =>
    a.createdAt >= b.createdAt ? a : b,
  );
  return { createdAt, sourceThreadId, sourceMessageId, seenIn };
}

export function tidyMemory(
  db: PrismaClient,
  scope: {
    userId: string;
    primaryBotId: string;
    sources: ReadonlyMap<string, { botId: string | null; spaceId: string | null }>;
  },
  edit: { content: string; about: "user" | "space" | "bot"; spaceId?: string; replaces: string[] },
) {
  const { userId, primaryBotId, sources } = scope;
  const { about, spaceId, replaces: ids } = edit;
  return nightEdit(db, ids, async (tx) => {
    if (!ids.length || (about === "space") !== !!spaceId)
      throw new Refused("Missing source or invalid space");
    const current = async (id: string) => {
      const source = sources.get(id);
      if (!source) throw new MemoryEditError();
      if (source.botId) {
        await requireMemorySpace(tx, userId, source.spaceId!);
        const bot = await tx.bot.findFirst({
          where: {
            id: source.botId,
            userId,
            spaceId: source.spaceId!,
            visibility: "private",
            archivedAt: null,
          },
          select: { id: true },
        });
        if (!bot) throw new MemoryEditError();
      }
      const row = await editableMemory(
        tx,
        { userId, spaceId: source.spaceId ?? "" },
        {
          id,
          botId: source.botId ?? primaryBotId,
          personal: "user",
          allSpaces: true,
          team: false,
          keepLevel: false,
        },
        new Refused("The person deleted this memory. Leave its copies unchanged."),
      );
      if (row.userId !== userId || row.botId !== source.botId || row.spaceId !== source.spaceId)
        throw new MemoryEditError();
      return row;
    };
    const old = await Promise.all(ids.map(current));
    const first = old[0]!;
    const target = {
      userId,
      spaceId: about === "bot" ? first.spaceId : (spaceId ?? null),
      botId: about === "bot" ? first.botId : null,
    };
    if (old.length === 1 && target.botId === first.botId && target.spaceId === first.spaceId)
      throw new Refused("A single source must move");
    const owner = await tx.user.findFirst({
      where: { id: userId, primaryBotId, dreamOn: true },
      select: { id: true },
    });
    if (!owner) throw new MemoryEditError();
    const checkShared = new Set<string>();
    for (const row of old) {
      if (about === "bot" && (!row.botId || row.botId !== target.botId))
        throw new Refused("Need sources from one bot");
      if (about === "space") {
        if (row.spaceId !== spaceId && row.botId !== primaryBotId)
          throw new Refused("Cannot move this source to that space");
        if (row.botId) checkShared.add(spaceId!);
      }
      if (about === "user" && !row.botId && row.spaceId) checkShared.add(row.spaceId);
    }
    if (spaceId) await requireMemorySpace(tx, userId, spaceId);
    if (
      checkShared.size &&
      (await tx.bot.findFirst({
        where: sharedWithFilter(userId, { in: [...checkShared] }),
        select: { id: true },
      }))
    )
      throw new Refused("This move would change access for a shared bot");

    const key = factKey(target, edit.content);
    await lockFacts(tx, [...old.map((row) => factKey(row, row.text)), key]);
    // Even an unchanged wording needs a new id so every source survives in history.
    const existing = await tx.memory.findFirst({ where: { ...key, id: { notIn: ids } } });
    if (existing) throw new Refused("Include the matching destination in replaces");
    const saved = await insertFact(tx, { ...key, ...newestSource(old) });
    for (const row of old) await changeActive(tx, row, { replacedById: saved.id }, current);
    return saved;
  });
}

export async function writeNightMemory(
  db: PrismaClient,
  scope: {
    userId: string;
    spaceId: string;
    botId: string;
    threadId: string;
    through: number;
    revision?: number;
  },
  edit: NightEdit,
) {
  const { userId, spaceId, botId, threadId, through } = scope;
  const level = activeMemories(scope, { scope: "bot", botId });
  const save = "content" in edit;
  const ids = save ? (edit.replaces ?? []) : edit.id ? [edit.id] : [];
  const { because, fromNote } = edit;
  return nightEdit(db, ids, async (tx) => {
    if (
      !save &&
      (!!edit.id === !!fromNote || !!because === !!edit.expired || (fromNote && !because))
    )
      throw new Refused("Need one target and one appropriate proof");
    if (fromNote && (ids.length || (save && because)))
      throw new Refused("Use an exact note transfer or retirement");
    if (
      save &&
      Array.isArray(edit.content) &&
      (!fromNote || !edit.content.length || edit.content.some((text) => !text.trim()))
    )
      throw new Refused("A list of memories requires note lines and non-empty contents");

    const where = { ...nightThreads(userId, botId, spaceId), id: threadId };
    if (!(await tx.thread.count({ where }))) throw new MemoryEditError();
    const current = (id: string) =>
      editableMemory(tx, scope, { id, botId, personal: false, team: false, keepLevel: true });
    const old = await Promise.all(ids.map(current));
    const keys = save ? [edit.content].flat().map((text) => factKey(level, text)) : [];
    await lockFacts(tx, [...old.map((row) => factKey(row, row.text)), ...keys]);
    let source: Pick<Memory, "sourceMessageId" | "sourceThreadId" | "createdAt"> | undefined;
    if (because) {
      [source] = await tx.$queryRaw<
        { sourceMessageId: string; sourceThreadId: string; createdAt: Date }[]
      >`
          SELECT e.id AS "sourceMessageId", t.id AS "sourceThreadId", e."createdAt"
          ${botMessages(userId, [botId])}
          AND t.id = ${threadId} AND t."sessionId" = e."sessionId" AND t."spaceId" = ${spaceId}
          AND b.id = ${botId} AND b."spaceId" = ${spaceId}
          AND e.id = ${because} AND e.seq <= ${through} AND ${personMessage} AND ${ENTRY_ON_CHAIN}`;
      if (!source) throw new Refused("Need an eligible message written by this person");
      const { createdAt } = source;
      if (
        old.some(
          (row) =>
            (row.seenIn.length || row.sourceThreadId !== threadId) && row.createdAt > createdAt,
        )
      )
        throw new Refused("A newer correction from another conversation takes precedence.");
    }
    let revision: number | undefined;
    if (edit.fromNote) {
      const location = { userId, spaceId, botId, scope: "bot", path: "MEMORY.md" };
      const note = await tx.memoryDocument.findFirst({ where: location });
      if (!note || scope.revision === undefined || note.revision !== scope.revision)
        throw new MemoryConflictError();
      const { content, newest } = takeLines(note.content, edit.fromNote);
      const updated = await writeRevision(
        tx,
        note,
        {
          content,
          expectedRevision: scope.revision,
          sourceThreadId: threadId,
        },
        location,
      );
      revision = updated.revision;
      // A note has neither a thread nor a message, even when a message explains its retirement.
      source = {
        sourceMessageId: null,
        sourceThreadId: null,
        createdAt: newest ?? note.createdAt,
      };
      if (!save) {
        const text = edit.fromNote.replace(/^\s*[-*+]\s+/, "");
        await insertFact(tx, { ...level, ...source, text, endedAt: new Date() });
        return { removed: true, revision };
      }
    }
    if (!save) {
      if (!source && (!edit.expired?.trim() || !old[0]!.text.includes(edit.expired)))
        throw new Refused("Quote the exact expiry words in the memory");
      await changeActive(tx, old[0]!, { endedAt: new Date() }, current);
      return { ended: edit.id };
    }
    if (!source && old.length < 2) throw new Refused("Need a person citation, note line or merge");
    const { createdAt, sourceThreadId, sourceMessageId, seenIn } = source
      ? { ...source, seenIn: [] }
      : newestSource(old);
    const results = [];
    for (const key of keys)
      results.push(await saveFact(tx, key, { sourceThreadId, sourceMessageId, seenIn }, createdAt));
    if (Array.isArray(edit.content)) return { saved: results, revision };
    const saved = results[0]!;
    if (!saved.created && ids.length) {
      await tx.memory.updateMany({
        where: {
          id: saved.id,
          ...activeMemory,
          ...(!because && { createdAt: { lt: createdAt } }),
        },
        data: { createdAt, sourceThreadId, sourceMessageId, seenIn: because ? undefined : seenIn },
      });
    }
    for (const row of old)
      if (row.id !== saved.id) await changeActive(tx, row, { replacedById: saved.id }, current);
    return { ...saved, revision };
  });
}
