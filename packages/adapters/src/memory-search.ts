import type { ConnectorTool } from "@tangow/adapter-kit";
import { ABOUT_YOU } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import {
  activeMemorySql,
  botMessages,
  ENTRY_ON_CHAIN,
  hiddenPeerRunIds,
  Prisma,
  personMessage,
  readableMemoryGroups,
  voiceMessage,
  voiceReply,
} from "@tangow/db";
import { z } from "zod";

export type MemorySearchScope = {
  userId: string;
  spaceId: string;
  botId: string;
  ownerId: string;
  sharedBotIds: string[];
  botIds: string[];
  allMemory?: boolean;
  memorySpaces?: ReadonlyMap<string, string>;
  memoryBots?: ReadonlyMap<string, string>;
  night?: { sessionId: string; through: number };
};

const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const grep = z.strictObject({
  pattern: z.string().min(1).max(256),
  in: z.enum(["conversations", "memories", "notes", "all"]),
  from: z.enum(["person", "bot"]).optional(),
  bot: z.string().min(1).max(200).optional(),
  after: date.optional(),
  before: date.optional(),
  limit: z.int().min(1).max(20).optional(),
});
const read = z.strictObject({
  id: z.string().min(1).max(200),
  context: z.int().min(0).max(3).optional(),
});

export const memorySearchTools: ConnectorTool[] = [
  {
    name: "memory_grep",
    description:
      "Search lines newest first. Case-insensitive Postgres regex with \\b and \\B, ^ and $ per line. Accents matter, e.g. [eé]. Use from for conversations or an exact bot name for conversations and memories. Dates are exclusive. When more, use before to go back.",
    inputSchema: z.toJSONSchema(grep),
    readOnly: true,
  },
  {
    name: "memory_read",
    description: "Read a source by id, optionally with up to three messages on each side.",
    inputSchema: z.toJSONSchema(read),
    readOnly: true,
  },
];

class PatternError extends Error {}

// Consume escaped pairs together so a literal backslash before b stays literal.
function postgresPattern(pattern: string) {
  return pattern.replace(/\\.|\(\?(?:P?<(?!=|!)|')/gs, (part) => {
    if (part === "\\b") return "\\y";
    if (part === "\\B") return "\\Y";
    if (part === "\\p" || part === "\\P")
      throw new PatternError("Unicode properties are unsupported. Use [[:alpha:]] for letters.");
    if (part.startsWith("("))
      throw new PatternError("Named groups are unsupported. Use (...) instead.");
    return part;
  });
}

export type MemorySource = {
  voice?: true;
  id: string;
  at: string;
  author: string;
  excerpt: string;
};
type Row = {
  voice: boolean | null;
  id: string;
  at: Date;
  author: string;
  excerpt: string;
  runId: string | null;
  sessionId: string | null;
  seq: number | null;
};
type Filter = Partial<z.infer<typeof grep>> & {
  id?: string;
  match?: string;
  near?: { sessionId: string; seq: number; earlier: boolean };
};

export function privateBotMemories(userId: string, bots: ReadonlyMap<string, string>) {
  return Prisma.sql`
    FROM memories m
    JOIN unnest(${[...bots.values()]}::text[], ${[...bots.keys()]}::text[]) choice(id, label)
      ON choice.id = m."botId"
    JOIN bots b ON b.id = m."botId" AND b."spaceId" = m."spaceId"
    JOIN spaces s ON s.id = b."spaceId" AND s."deletingAt" IS NULL
    JOIN space_members sm ON sm."spaceId" = s.id AND sm."userId" = m."userId"
    WHERE m."userId" = ${userId} AND b."userId" = ${userId}
      AND b.visibility = 'private' AND b."archivedAt" IS NULL AND ${activeMemorySql}`;
}

function records(scope: MemorySearchScope, filter: Filter) {
  const { userId, spaceId, botId, ownerId } = scope;
  const queries: Prisma.Sql[] = [];
  const all = !filter.in || filter.in === "all";
  const personal = userId === ownerId;
  if (!filter.near && !filter.from) {
    if (all || filter.in === "memories") {
      if (!scope.night && !filter.bot)
        queries.push(Prisma.sql`
        SELECT m.id, m."createdAt" AS at, 'channel memory: ' || g.name AS author, m.text AS body,
          NULL::text AS "runId", NULL::text AS "sessionId", NULL::int AS seq, NULL::boolean AS voice
        FROM (${readableMemoryGroups(userId)}) g
        JOIN memories m ON m."groupId" = g.id AND m."spaceId" = g."spaceId"
        WHERE m."replacedById" IS NULL AND m."endedAt" IS NULL
          AND (${scope.allMemory ?? false} OR (g."spaceId" = ${spaceId} AND EXISTS (
            SELECT 1 FROM chat_group_members gm WHERE gm."groupId" = g.id AND gm."botId" = ${botId}
          )))`);
      const bots = personal && !scope.night ? scope.memoryBots : undefined;
      if (bots?.size)
        queries.push(Prisma.sql`
        SELECT m.id, m."createdAt" AS at, (CASE WHEN cardinality(m."seenIn") > 0 THEN 'app memory: ' ELSE 'memory: ' END) || choice.label AS author, m.text AS body,
          NULL::text AS "runId", NULL::text AS "sessionId", NULL::int AS seq, NULL::boolean AS voice
        ${privateBotMemories(userId, bots)}
        ${filter.bot ? Prisma.sql`AND lower(b.name) = lower(${filter.bot})` : Prisma.empty}`);
      const spaces = personal && !filter.bot && scope.memorySpaces;
      if (spaces)
        queries.push(Prisma.sql`
        SELECT m.id, m."createdAt" AS at, (CASE WHEN cardinality(m."seenIn") > 0 THEN 'app memory: ' ELSE 'memory: ' END) || choice.label AS author, m.text AS body,
          NULL::text AS "runId", NULL::text AS "sessionId", NULL::int AS seq, NULL::boolean AS voice
        FROM memories m
        JOIN spaces s ON s.id = m."spaceId" AND s."deletingAt" IS NULL
        JOIN unnest(${[...spaces.values()]}::text[], ${[...spaces.keys()]}::text[]) choice(id, label)
          ON choice.id = s.id
        JOIN space_members sm ON sm."spaceId" = s.id AND sm."userId" = m."userId"
        WHERE m."userId" = ${userId} AND m."botId" IS NULL AND ${activeMemorySql}`);
      queries.push(Prisma.sql`
      SELECT id, "createdAt" AS at, CASE WHEN cardinality("seenIn") > 0 THEN 'app memory' ELSE 'memory' END AS author, text AS body,
        NULL::text AS "runId", NULL::text AS "sessionId", NULL::int AS seq, NULL::boolean AS voice
      FROM memories
      WHERE ${activeMemorySql} ${scope.night ? Prisma.sql`AND "userId" = ${userId}` : Prisma.empty} AND (
        ("userId" = ${userId} AND "botId" IS NULL AND
          ((${!spaces} AND "spaceId" = ${spaceId}) OR (${personal} AND "spaceId" IS NULL)))
        OR ("spaceId" = ${spaceId} AND "botId" = ${botId} AND ("userId" = ${userId} OR "userId" IS NULL))
      ) ${filter.bot ? Prisma.sql`AND "botId" IN (SELECT id FROM bots WHERE id = ${botId} AND lower(name) = lower(${filter.bot}))` : Prisma.empty}`);
    }
    if (!filter.bot && (all || filter.in === "notes"))
      queries.push(Prisma.sql`
      SELECT id, "updatedAt" AS at, 'note: ' || path AS author, content AS body,
        NULL::text AS "runId", NULL::text AS "sessionId", NULL::int AS seq, NULL::boolean AS voice
      FROM memory_documents WHERE ${scope.night ? Prisma.sql`scope <> 'team' AND` : Prisma.empty} (
        ("userId" = ${userId} AND scope = 'user' AND "botId" IS NULL AND
          ("spaceId" = ${spaceId} OR (${personal} AND "spaceId" IS NULL AND path = ${ABOUT_YOU.path})))
        OR ("spaceId" = ${spaceId} AND "botId" = ${botId} AND
          ((scope = 'bot' AND "userId" = ${userId}) OR (scope = 'team' AND "userId" = ${ownerId}))))`);
  }
  if (all || filter.in === "conversations") {
    const near = filter.near;
    // Keep the expensive chain test outside the text filter, including for a broad search.
    queries.push(Prisma.sql`
      SELECT id, at, sender || ' (' || name || ')' AS author,
        body, "runId", "sessionId", seq, voice FROM (
        SELECT * FROM (
          SELECT e.id, e."createdAt" AS at, ${voiceMessage} AS voice, e."sessionId", e.seq,
            CASE WHEN e.type = 'assistant.text' AND e.payload->>'toPerson' = 'true'
              THEN NULL ELSE e."runId" END AS "runId",
            (CASE WHEN ${voiceReply} THEN 'voice'
              WHEN e.type <> 'user.message' THEN 'bot'
              WHEN ${personMessage} THEN 'person'
              ELSE 'external' END) AS sender, b.name,
            array_to_string(ARRAY(
              SELECT block->>'text' FROM jsonb_array_elements(e.payload->'blocks') block
              WHERE block->>'kind' = 'text'
            ), chr(10)) AS body
          ${botMessages(userId, scope.sharedBotIds)}
            AND t."spaceId" = b."spaceId"
            AND b.id = ANY(${scope.botIds}::text[])
            ${scope.night ? Prisma.sql`AND e."sessionId" = ${scope.night.sessionId} AND e.seq <= ${scope.night.through}` : Prisma.empty}
            ${filter.after ? Prisma.sql`AND e."createdAt" > ${new Date(filter.after)}` : Prisma.empty}
            ${filter.before ? Prisma.sql`AND e."createdAt" < ${new Date(filter.before)}` : Prisma.empty}
            ${filter.id ? Prisma.sql`AND e.id = ${filter.id}` : Prisma.empty}
            ${filter.bot ? Prisma.sql`AND lower(b.name) = lower(${filter.bot})` : Prisma.empty}
            ${near ? Prisma.sql`AND e."sessionId" = ${near.sessionId} AND e.seq ${near.earlier ? Prisma.sql`<` : Prisma.sql`>`} ${near.seq}` : Prisma.empty}
          OFFSET 0
        ) msg
        WHERE body <> ''
          ${filter.from ? Prisma.sql`AND sender = ${filter.from}` : Prisma.empty}
          ${filter.pattern ? Prisma.sql`AND regexp_like(body, ${filter.pattern}, 'in')` : Prisma.empty}
        OFFSET 0
      ) e WHERE ${ENTRY_ON_CHAIN}`);
  }
  if (!queries.length)
    throw new PatternError(
      "Use from only with conversations and bot only with conversations or memories.",
    );
  return Prisma.join(queries, " UNION ALL ");
}

async function visible(
  tx: Prisma.TransactionClient,
  scope: MemorySearchScope,
  filter: Filter,
  count: number,
) {
  const { pattern, near } = filter;
  const query = records(scope, filter);
  // Center long reads around the actual line found, including in notes longer than the prompt.
  const excerpt = pattern
    ? Prisma.sql`substring(line FROM greatest(1, regexp_instr(line, ${pattern}, 1, 1, 0, 'i') - 160) FOR 600)`
    : filter.match
      ? Prisma.sql`substring(body FROM greatest(1, strpos(body, ${filter.match}) - 1500) FOR 4000)`
      : Prisma.sql`left(body, 4000)`;
  const rows: Row[] = [];
  // Many consecutive matches can belong to hidden peer runs.
  const pageSize = Math.max(count, 100);
  for (let offset = 0; rows.length < count; offset += pageSize) {
    const page = await tx.$queryRaw<Row[]>`
      SELECT id, at, author, "runId", "sessionId", seq, voice, ${excerpt} AS excerpt
      FROM (
        SELECT id, at, author, "runId", "sessionId", seq, voice, ${pattern ? Prisma.sql`line` : Prisma.sql`body`}
        FROM (${query}) sources
        ${pattern ? Prisma.sql`CROSS JOIN LATERAL string_to_table(body, chr(10)) WITH ORDINALITY AS lines(line, n)` : Prisma.empty}
        WHERE true
          ${pattern ? Prisma.sql`AND line ~* ${pattern}` : Prisma.empty}
          ${filter.id ? Prisma.sql`AND id = ${filter.id}` : Prisma.empty}
          ${filter.after ? Prisma.sql`AND at > ${new Date(filter.after)}` : Prisma.empty}
          ${filter.before ? Prisma.sql`AND at < ${new Date(filter.before)}` : Prisma.empty}
        ORDER BY ${near ? (near.earlier ? Prisma.sql`seq DESC` : Prisma.sql`seq ASC`) : Prisma.sql`at DESC, id`}
          ${pattern ? Prisma.sql`, n` : Prisma.empty}
        LIMIT ${pageSize} OFFSET ${offset}
      ) page`;
    const hidden = await hiddenPeerRunIds(
      tx,
      page.flatMap((row) => row.runId ?? []),
    );
    rows.push(...page.filter((row) => !row.runId || !hidden.has(row.runId)));
    if (page.length < pageSize) break;
  }
  return rows.slice(0, count);
}

function source({ id, at, author, excerpt, voice }: Row): MemorySource {
  return { id, at: at.toISOString(), author, excerpt, ...(voice && { voice: true }) };
}

export async function searchMemory(
  prisma: PrismaClient,
  scope: MemorySearchScope,
  name: string,
  args: unknown,
  hits?: ReadonlyMap<string, string>,
) {
  try {
    if (name === "memory_grep") {
      const parsed = grep.safeParse(args);
      if (!parsed.success) return { error: z.prettifyError(parsed.error) };
      const filter = { ...parsed.data, pattern: postgresPattern(parsed.data.pattern) };
      const limit = filter.limit ?? 8;
      const matches = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '2s'`;
        return visible(tx, scope, filter, limit + 1);
      });
      return { lines: matches.slice(0, limit).map(source), more: matches.length > limit };
    }
    if (name !== "memory_read") return { error: "Unknown tool." };
    const parsed = read.safeParse(args);
    if (!parsed.success) return { error: z.prettifyError(parsed.error) };
    const { id, context } = parsed.data;
    return await prisma.$transaction(async (tx) => {
      const [row] = await visible(tx, scope, { id, match: hits?.get(id) }, 1);
      if (!row) return { error: "Source not found." };
      if (!context || !row.sessionId || row.seq === null) return { sources: [source(row)] };
      const anchor = { sessionId: row.sessionId, seq: row.seq };
      const neighbours = (earlier: boolean) =>
        visible(tx, scope, { near: { ...anchor, earlier } }, context);
      return {
        sources: [...(await neighbours(true)).reverse(), row, ...(await neighbours(false))].map(
          source,
        ),
      };
    });
  } catch (error) {
    if (error instanceof PatternError) return { error: error.message };
    const code = (
      error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } }
    ).meta?.driverAdapterError?.cause?.originalCode;
    if (code === "2201B") return { error: "Invalid regex. Check the pattern syntax." };
    if (code === "57014")
      return {
        error: "Search timed out. Narrow the dates with after or before, or simplify the pattern.",
      };
    return { error: "Memory search failed." };
  }
}
