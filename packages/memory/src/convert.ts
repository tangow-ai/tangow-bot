import { randomUUID } from "node:crypto";
import { ABOUT_YOU } from "@tangow/adapter-kit";
import type { MemoryDocument, Prisma, PrismaClient } from "@tangow/db";
import { databaseErrorCodes, isMemoryStarter, memoryLevel, withTransactionRetry } from "@tangow/db";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { visit } from "unist-util-visit";
import { factKey, lockFacts, saveFact } from "./facts.js";

const conversionPrefix = "converted:";

export class MemoryConversionError extends Error {
  constructor(id: string, error: unknown) {
    // The CLI prints this diagnostic. Never include a driver message, query or note text.
    const name =
      error instanceof Error && /^[A-Za-z][A-Za-z0-9]*$/.test(error.name)
        ? error.name
        : "UnknownError";
    const { code, databaseCode } = databaseErrorCodes(error);
    const codes = [code, databaseCode].filter(
      (value) => typeof value === "string" && /^[A-Z0-9]{5}$/.test(value),
    );
    super(`Memory conversion stopped at document ${id} (${[name, ...codes].join(" ")}).`);
  }
}

function splitNote(content: string, level: ReturnType<typeof memoryLevel>, ownedBotName?: string) {
  const tree = fromMarkdown(content, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  let notes = 0;
  visit(tree, "list", (node) => {
    if (!node.ordered) notes += node.children.length;
  });

  // Use Markdown for structure only. Slice the original bytes, including escapes and whitespace.
  const bullets: string[] = [];
  let rest = "";
  let offset = 0;
  // A heading or lead-in can qualify every following bullet, even reversing its meaning.
  const first = tree.children.findIndex((node) => node.type === "list");
  if (first < 0) return { bullets, notes, keptForContext: 0, content };
  const prefix = content.slice(0, tree.children[first]?.position?.start.offset);
  let opening = !prefix.trim() || isMemoryStarter(prefix, level, ownedBotName);
  let keptForContext = 0;
  for (const list of tree.children.slice(first)) {
    if (list.type !== "list" || list.ordered) {
      opening = false;
      continue;
    }
    for (const item of list.children) {
      const paragraph = item.children[0];
      const position = item.position;
      if (
        position?.start.column !== 1 ||
        position.start.line !== position.end.line ||
        item.checked != null ||
        paragraph?.type !== "paragraph" ||
        paragraph.children.some((node) => node.type !== "text")
      )
        continue;
      const start = position.start.offset!;
      const end = position.end.offset!;
      const line = content.slice(start, end);
      // Markdown can parse a pipe-delimited row or a shallowly indented child as a peer.
      if (!/^[-*+] \S/.test(line) || line.includes("|")) continue;
      if (/^(?:\r\n|[\r\n])[ \t]+(?:[-*+]|\d+[.)])[ \t]/.test(content.slice(end))) continue;
      if (!opening) {
        keptForContext++;
        continue;
      }
      bullets.push(line.slice(2).trimEnd());
      notes--;
      rest += content.slice(offset, start);
      offset = end + (content.startsWith("\r\n", end) ? 2 : 1);
    }
  }
  return { bullets, notes, keptForContext, content: rest + content.slice(offset) };
}

function audience(
  doc: MemoryDocument & {
    bot: { userId: string; spaceId: string; archivedAt: Date | null } | null;
  },
) {
  const { userId, spaceId, botId, bot, path, scope } = doc;
  if (
    scope === "user" &&
    botId === null &&
    path === (spaceId === null ? ABOUT_YOU.path : "MEMORY.md")
  )
    return { userId, spaceId, botId };
  if (!bot || bot.archivedAt || bot.spaceId !== spaceId || path !== "MEMORY.md") return;
  if (scope === "bot") return { userId, spaceId, botId };
  // Only the owner's copy is ever read as team context, including after unsharing.
  if (scope === "team" && userId === bot.userId) return { userId: null, spaceId, botId };
}

function counts() {
  return { documents: 0, convertible: 0, notes: 0, keptForContext: 0, duplicates: 0 };
}

async function convertDocument(
  tx: Prisma.TransactionClient,
  id: string,
  preview: Set<string> | undefined,
) {
  if (preview) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  else await tx.$queryRaw`SELECT id FROM memory_documents WHERE id = ${id} FOR UPDATE`;
  const doc = await tx.memoryDocument.findUnique({
    where: { id },
    include: { bot: { select: { userId: true, spaceId: true, archivedAt: true, name: true } } },
  });
  if (!doc) return;
  const keys = audience(doc);
  if (!keys) return;
  // Legacy documents have no person foreign key. Never infer a different owner.
  if (
    keys.userId !== null &&
    !(await tx.user.findUnique({ where: { id: keys.userId }, select: { id: true } }))
  )
    return;

  const level = memoryLevel(keys);
  const { bullets, notes, keptForContext, content } = splitNote(
    doc.content,
    level,
    doc.bot?.userId === doc.userId ? doc.bot.name : undefined,
  );
  const facts = [...new Set(bullets)].map((text) => factKey(keys, text));
  const result = { level, convertible: bullets.length, notes, keptForContext } as const;
  let duplicates = bullets.length - facts.length;
  if (!facts.length) return { ...result, duplicates };
  if (preview) {
    for (const fact of facts) {
      const key = JSON.stringify(fact);
      if (preview.has(key) || (await tx.memory.findFirst({ where: fact, select: { id: true } })))
        duplicates++;
      preview.add(key);
    }
    return { ...result, duplicates };
  }

  const dates = new Map<string, Date>();
  const revisions = await tx.memoryRevision.findMany({
    where: { documentId: id },
    orderBy: { revision: "asc" },
    select: { content: true, createdAt: true },
  });
  // Only the current note needs Markdown parsing. Match whole lines in older snapshots.
  const missing = new Set(bullets);
  for (const revision of revisions) {
    for (const line of revision.content.split(/\r\n?|\n/)) {
      if (!/^[-*+] /.test(line)) continue;
      const text = line.slice(2).trimEnd();
      if (missing.delete(text)) dates.set(text, revision.createdAt);
    }
    if (!missing.size) break;
  }
  await lockFacts(tx, facts);
  for (const fact of facts) {
    const saved = await saveFact(
      tx,
      fact,
      { sourceThreadId: null, sourceMessageId: null },
      dates.get(fact.text) ?? doc.createdAt,
    );
    if (!saved.created) duplicates++;
  }
  // The new snapshot marks the boundary between the old history and subsequent edits.
  const revision = doc.revision + 1;
  await tx.memoryDocument.update({ where: { id }, data: { content, revision } });
  await tx.memoryRevision.create({
    data: { id: `${conversionPrefix}${randomUUID()}`, documentId: id, revision, content },
  });
  return { ...result, duplicates };
}

export async function convertMemories(prisma: PrismaClient, mode: "dry-run" | "apply") {
  const totals = { user: counts(), space: counts(), bot: counts(), team: counts() };
  const documents = await prisma.memoryDocument.findMany({
    where: { path: { in: [ABOUT_YOU.path, "MEMORY.md"] } },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  // Nullable keys allowed multiple main documents for one person. Simulate earlier inserts.
  const preview = mode === "dry-run" ? new Set<string>() : undefined;
  for (const { id } of documents) {
    const result = await withTransactionRetry(() =>
      prisma.$transaction((tx) => convertDocument(tx, id, preview), { timeout: 60_000 }),
    ).catch((error: unknown) => {
      throw new MemoryConversionError(id, error);
    });
    if (!result) continue;
    const total = totals[result.level];
    total.documents++;
    total.convertible += result.convertible;
    total.notes += result.notes;
    total.keptForContext += result.keptForContext;
    total.duplicates += result.duplicates;
  }
  return totals;
}

// Only conversion writes these snapshot ids. A later note edit must survive a delayed purge.
export async function purgeConvertedRevisions(prisma: PrismaClient) {
  const cutoffs = await prisma.memoryRevision.groupBy({
    by: ["documentId"],
    where: { id: { startsWith: conversionPrefix } },
    _max: { revision: true },
  });
  let purgedRevisions = 0;
  for (const { documentId, _max } of cutoffs) {
    if (_max.revision === null) continue;
    const { count } = await prisma.memoryRevision.deleteMany({
      where: { documentId, revision: { lt: _max.revision } },
    });
    purgedRevisions += count;
  }
  return { purgedRevisions };
}
