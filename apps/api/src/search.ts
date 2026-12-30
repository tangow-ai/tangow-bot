import { isCaptureArtifact } from "@tangow/adapters";
import type {
  Actor,
  HomeWidgetLibrary,
  LibraryArtifact,
  MessageBlock,
  SearchHit,
} from "@tangow/contracts";
import { LINK_BLOCK_KINDS, toThreadEntry } from "@tangow/contracts";
import { extractLinksFromText, matchesSearchQuery, snippetAroundMatch } from "@tangow/core";
import type { PrismaClient, SessionEntryRow } from "@tangow/db";
import {
  botMessages,
  ENTRY_ON_CHAIN,
  groupMembershipFilter,
  groupPersonSql,
  MESSAGE_ENTRY_TYPES,
  ownBotThread,
  Prisma,
  sessionEntryFromRow,
  sharedWithFilter,
} from "@tangow/db";
import { threadEntriesForViewer } from "./thread-message-pages.js";
import { userFileArtifact } from "./user-file-artifact.js";

const LIBRARY_PAGE_SIZE = 100;
const LIBRARY_MAX_PAGES = 10;
const LIBRARY_MAX_VISIBLE = 300;

const SEARCH_LIMIT = 25;
/** Cap name matches so content hits (messages/files/links/routines) keep most of the budget. */
const CONVERSATION_HIT_LIMIT = 5;
/** The JSON path of the blocks the SQL pre-filter may match: never a link's card or mention. */
const SEARCHABLE_BLOCKS = `$[*] ? (!exists(@.kind) || (${[...LINK_BLOCK_KINDS]
  .map((kind) => `@.kind != "${kind}"`)
  .join(" && ")}))`;

/** The columns of a searched entry, its own bot named apart from the thread's. */
const ENTRY_COLUMNS = Prisma.sql`e.id, e."sessionId", e.seq, e."parentId", e.type, e.payload,
  e."botId" AS "entryBotId", e."runId", e."createdAt"`;
type EntryColumns = Omit<SessionEntryRow, "botId"> & { entryBotId: string | null };

/** The rows the thread shows, by the rule its own view follows: a hidden peer run stays out. */
async function shownRows<R extends EntryColumns>(
  prisma: PrismaClient,
  rows: R[],
  viewerId?: string,
): Promise<R[]> {
  const entries = rows.map(({ entryBotId, ...row }) =>
    toThreadEntry(sessionEntryFromRow({ ...row, botId: entryBotId })),
  );
  const shown = new Map<string, unknown>(
    (await threadEntriesForViewer(prisma, entries, viewerId)).map((entry) => [
      entry.id,
      entry.payload,
    ]),
  );
  return rows.flatMap((row) => {
    if (!shown.has(row.id)) return [];
    return viewerId === undefined ? [row] : [{ ...row, payload: shown.get(row.id) }];
  });
}

/**
 * Up to SEARCH_LIMIT matching rows the thread shows, read a page at a time, so the matches of a
 * hidden peer run never take a result slot.
 */
async function shownMatches<R extends EntryColumns>(
  prisma: PrismaClient,
  page: (offset: number) => Promise<R[]>,
  group?: { viewerId: string; query: string },
): Promise<R[]> {
  const shown: R[] = [];
  for (let offset = 0; shown.length < SEARCH_LIMIT; offset += SEARCH_LIMIT) {
    const rows = await page(offset);
    for (const row of await shownRows(prisma, rows, group?.viewerId)) {
      // Only a match in the viewer's blocks counts towards the page limit.
      if (!group || matchesSearchQuery(group.query, JSON.stringify(blocksOfRow(row))))
        shown.push(row);
    }
    if (rows.length < SEARCH_LIMIT) break;
  }
  return shown.slice(0, SEARCH_LIMIT);
}

function blocksOfRow(row: EntryColumns): MessageBlock[] {
  return (row.payload as { blocks: MessageBlock[] }).blocks;
}

type WidgetVersion = HomeWidgetLibrary["widgets"][number]["versions"][number];

/** A version in the Library is a drawing the person can still see, even before blocks carried a version id. */
export async function homeWidgetDrawings(
  prisma: PrismaClient,
  userId: string,
  widgetIds: string[],
  primaryBotId?: string,
) {
  const versions = new Map<string, WidgetVersion[]>();
  if (!widgetIds.length) return versions;
  // A run can draw the same widget twice. Join its messages once and keep each drawing.
  const rows = await prisma.$queryRaw<
    Array<
      EntryColumns & {
        widgetId: string;
        spaceId: string;
        botId: string | null;
        groupId: string | null;
        editable: boolean;
      }
    >
  >`
    SELECT ${ENTRY_COLUMNS}, w.id AS "widgetId", t."spaceId", t."botId", t."groupId",
      (b."archivedAt" IS NULL AND (t."botId" IS NOT NULL OR EXISTS (
        SELECT 1 FROM chat_group_members m WHERE m."groupId" = t."groupId" AND m."botId" = b.id
      )) AND (b.id = ${primaryBotId ?? null} OR
        (w."groupId" IS NULL AND b.id = w."botId") OR EXISTS (
          SELECT 1 FROM chat_group_members m WHERE m."groupId" = w."groupId" AND m."botId" = b.id
        ))) IS TRUE AS editable
    FROM (SELECT DISTINCT "widgetId", "runId" FROM home_widget_versions
          WHERE "widgetId" = ANY(${widgetIds}::text[])) v
    JOIN home_widgets w ON w.id = v."widgetId"
    JOIN session_entries e ON e."runId" = v."runId"
    JOIN sessions s ON s.id = e."sessionId" AND s.kind = 'thread'
    JOIN threads t ON t.id = s."threadId"
    JOIN spaces sp ON sp.id = t."spaceId" AND sp."deletingAt" IS NULL
    JOIN space_members sm ON sm."spaceId" = sp.id AND sm."userId" = ${userId}
    JOIN bots b ON b.id = e."botId" AND b."userId" = ${userId}
    LEFT JOIN chat_groups g ON g.id = t."groupId"
    WHERE CASE WHEN e.type = 'assistant.text' THEN e.payload @? '$.blocks[*].homeWidgetId' END
      AND ((t."userId" = ${userId} AND t."botId" = b.id AND b."archivedAt" IS NULL)
        OR (g."archivedAt" IS NULL AND ${groupPersonSql(userId, Prisma.sql`g.id`)}
          AND EXISTS (SELECT 1 FROM chat_group_members m JOIN bots live ON live.id = m."botId"
            WHERE m."groupId" = g.id AND live."archivedAt" IS NULL)))
      AND ${ENTRY_ON_CHAIN}
    ORDER BY e."createdAt" DESC, e.seq DESC, e.id
  `;
  for (const row of await shownRows(prisma, rows, userId)) {
    for (const block of blocksOfRow(row)) {
      if (block.kind !== "widget" || block.homeWidgetId !== row.widgetId) continue;
      const drawings = versions.get(row.widgetId) ?? [];
      drawings.push({
        artifactId: block.artifactId,
        messageId: row.id,
        createdAt: row.createdAt.toISOString(),
        spaceId: row.spaceId,
        ...(row.groupId ? { groupId: row.groupId } : { botId: row.botId! }),
        editable: row.editable,
      });
      versions.set(row.widgetId, drawings);
    }
  }
  return versions;
}

async function findArtifactMessages(
  prisma: PrismaClient,
  actor: Actor,
  artifacts: Array<{ id: string; targetId: string }>,
  target: "bot" | "group",
  sharedBotIds: string[],
): Promise<Map<string, { id: string; seq: number }>> {
  if (artifacts.length === 0) return new Map();
  const targetColumn =
    target === "bot" ? Prisma.sql`COALESCE(t."botId", t."memberBotId")` : Prisma.sql`t."groupId"`;
  const threadOwner =
    target === "bot"
      ? Prisma.sql`t."userId" = ${actor.userId}`
      : groupPersonSql(actor.userId, Prisma.sql`t."groupId"`);
  const ids = artifacts.map(({ id }) => id);
  const targetIds = artifacts.map(({ targetId }) => targetId);
  // One read of each of these threads, however many files are looked up. OFFSET 0 keeps the chain
  // check, the costly part, for the few messages that hold one of the files.
  const rows = await prisma.$queryRaw<Array<EntryColumns & { artifactId: string }>>(
    Prisma.sql`
      SELECT * FROM (
        SELECT e.*, row_number() OVER (PARTITION BY e."artifactId" ORDER BY e.seq DESC) AS nth
        FROM threads t
        INNER JOIN sessions s ON s."threadId" = t.id AND s.kind = 'thread'
        CROSS JOIN LATERAL (
          SELECT file."artifactId", ${ENTRY_COLUMNS}
          FROM session_entries e
          CROSS JOIN LATERAL (
            SELECT DISTINCT id #>> '{}' AS "artifactId"
            FROM jsonb_path_query(e.payload, '$.blocks[*].artifactId') id
          ) file
          WHERE e."sessionId" = s.id
            AND e.type IN ${MESSAGE_ENTRY_TYPES}
            AND e.payload @? '$.blocks[*].artifactId'
            AND ${targetColumn} =
              (${targetIds}::text[])[array_position(${ids}::text[], file."artifactId")]
          OFFSET 0
        ) e
        WHERE t."spaceId" = ${actor.spaceId}
          AND ${threadOwner}
          AND ${targetColumn} = ANY(${targetIds}::text[])
          AND ${ownBotThread(sharedBotIds)}
          AND ${ENTRY_ON_CHAIN}
      ) message
      WHERE nth <= ${SEARCH_LIMIT}
      ORDER BY "artifactId", seq DESC
    `,
  );
  // Each file's newest message the thread shows: one a hidden peer run wrote does not count.
  const newest = new Map<string, { id: string; seq: number }>();
  for (const { artifactId, id, seq } of await shownRows(prisma, rows)) {
    if (!newest.has(artifactId)) newest.set(artifactId, { id, seq });
  }
  return newest;
}

/**
 * What the bots handed over to the actor in this space, newest first: files and widgets from a
 * run, in the actor's own bot threads and in channels they belong to. Versions of one name from
 * one bot in one place are one entry, carried by the newest the actor still sees.
 */
export async function listLibraryArtifacts(
  prisma: PrismaClient,
  actor: Actor,
): Promise<LibraryArtifact[]> {
  const sharedBotIds = (
    await prisma.bot.findMany({
      where: sharedWithFilter(actor.userId, actor.spaceId),
      select: { id: true },
    })
  ).map((bot) => bot.id);
  const where: Prisma.ArtifactWhereInput = {
    spaceId: actor.spaceId,
    runId: { not: null },
    isLinkPreview: false,
    OR: [
      { userId: actor.userId, groupId: null, botId: { not: null }, bot: { archivedAt: null } },
      {
        group: {
          ...groupMembershipFilter(actor.userId, actor.spaceId),
          archivedAt: null,
          // A channel with no active bot cannot be opened, so its files are not listed.
          members: { some: { bot: { archivedAt: null } } },
        },
      },
    ],
  };
  const entries = new Map<string, LibraryArtifact>();
  const seen = new Set<string>();
  let visible = 0;
  for (let page = 0; page < LIBRARY_MAX_PAGES && visible < LIBRARY_MAX_VISIBLE; page++) {
    const rows = await prisma.artifact.findMany({
      where,
      include: { bot: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: page * LIBRARY_PAGE_SIZE,
      take: LIBRARY_PAGE_SIZE,
    });
    const candidates = rows.filter((row) => !isCaptureArtifact(row));
    const inBotThread = candidates.filter((row) => !row.groupId);
    const inChannel = candidates.filter((row) => row.groupId);
    const messages = new Map([
      ...(await findArtifactMessages(
        prisma,
        actor,
        inBotThread.map((row) => ({ id: row.id, targetId: row.botId! })),
        "bot",
        sharedBotIds,
      )),
      ...(await findArtifactMessages(
        prisma,
        actor,
        inChannel.map((row) => ({ id: row.id, targetId: row.groupId! })),
        "group",
        sharedBotIds,
      )),
    ]);
    for (const row of candidates) {
      const message = messages.get(row.id);
      // A file attached while pages are read shifts rows, so one can come up twice.
      if (!message || visible === LIBRARY_MAX_VISIBLE || seen.has(row.id)) continue;
      seen.add(row.id);
      visible++;
      const key = JSON.stringify([row.groupId, row.botId, row.name]);
      const version = {
        id: row.id,
        messageId: message.id,
        size: row.size,
        createdAt: row.createdAt.toISOString(),
      };
      const entry = entries.get(key);
      if (entry) {
        entry.versions.push(version);
        continue;
      }
      entries.set(key, {
        id: row.id,
        name: row.name,
        mimeType: row.mimeType,
        size: row.size,
        createdAt: row.createdAt.toISOString(),
        botId: row.botId,
        botName: row.bot?.name ?? null,
        groupId: row.groupId,
        isWidget: row.isWidget,
        messageId: message.id,
        versions: [version],
      });
    }
    if (rows.length < LIBRARY_PAGE_SIZE) break;
  }
  return [...entries.values()];
}

export async function querySpaceSearch(
  prisma: PrismaClient,
  actor: Actor,
  q: string,
): Promise<SearchHit[]> {
  const query = q.trim();
  if (!query) return [];

  const conversationHits: SearchHit[] = [];
  const contentHits: SearchHit[] = [];
  const seen = new Set<string>();

  function pushInto(bucket: SearchHit[], hit: SearchHit, limit: number) {
    const key = [
      hit.kind,
      hit.botId ?? "",
      hit.groupId ?? "",
      hit.messageId ?? "",
      hit.artifactId ?? "",
      hit.routineId ?? "",
      hit.url ?? "",
    ].join(":");
    if (seen.has(key) || bucket.length >= limit) return;
    seen.add(key);
    bucket.push(hit);
  }

  const bots = await prisma.bot.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      archivedAt: null,
      OR: [
        { name: { contains: query, mode: "insensitive" } },
        { title: { contains: query, mode: "insensitive" } },
        { description: { contains: query, mode: "insensitive" } },
      ],
    },
    take: CONVERSATION_HIT_LIMIT,
  });
  for (const bot of bots) {
    pushInto(
      conversationHits,
      {
        kind: "conversation",
        botId: bot.id,
        botName: bot.name,
        title: bot.name,
        snippet: bot.title || bot.description || bot.name,
      },
      CONVERSATION_HIT_LIMIT * 2,
    );
  }

  const groups = await prisma.chatGroup.findMany({
    where: {
      ...groupMembershipFilter(actor.userId, actor.spaceId),
      name: { contains: query, mode: "insensitive" },
    },
    take: CONVERSATION_HIT_LIMIT,
  });
  for (const group of groups) {
    pushInto(
      conversationHits,
      {
        kind: "conversation",
        groupId: group.id,
        groupName: group.name,
        title: group.name,
        snippet: group.name,
      },
      CONVERSATION_HIT_LIMIT * 2,
    );
  }

  const contentBudget = Math.max(0, SEARCH_LIMIT - conversationHits.length);
  const sharedBotIds = (
    await prisma.bot.findMany({
      where: sharedWithFilter(actor.userId, actor.spaceId),
      select: { id: true },
    })
  ).map((bot) => bot.id);

  const artifacts = await prisma.artifact.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      groupId: null,
      botId: { not: null },
      ...userFileArtifact,
      name: { contains: query, mode: "insensitive" },
      bot: { archivedAt: null },
    },
    include: { bot: { select: { name: true } } },
    take: SEARCH_LIMIT,
  });
  const botArtifactMessages = await findArtifactMessages(
    prisma,
    actor,
    artifacts.flatMap((artifact) =>
      artifact.botId && artifact.bot ? [{ id: artifact.id, targetId: artifact.botId }] : [],
    ),
    "bot",
    sharedBotIds,
  );
  for (const artifact of artifacts) {
    if (!artifact.botId || !artifact.bot) continue;
    const message = botArtifactMessages.get(artifact.id);
    if (!message) continue;
    pushInto(
      contentHits,
      {
        kind: "file",
        botId: artifact.botId,
        botName: artifact.bot.name,
        title: artifact.name,
        snippet: `${artifact.mimeType} · ${artifact.size} bytes`,
        artifactId: artifact.id,
        messageId: message.id,
        seq: message.seq,
      },
      contentBudget,
    );
  }

  // A group's files are everyone's in it, whoever added them.
  const groupArtifacts = await prisma.artifact.findMany({
    where: {
      spaceId: actor.spaceId,
      group: groupMembershipFilter(actor.userId),
      ...userFileArtifact,
      name: { contains: query, mode: "insensitive" },
    },
    include: { group: { select: { name: true } } },
    take: SEARCH_LIMIT,
  });
  const groupArtifactMessages = await findArtifactMessages(
    prisma,
    actor,
    groupArtifacts.flatMap((artifact) =>
      artifact.groupId && artifact.group ? [{ id: artifact.id, targetId: artifact.groupId }] : [],
    ),
    "group",
    sharedBotIds,
  );
  for (const artifact of groupArtifacts) {
    if (!artifact.groupId || !artifact.group) continue;
    const message = groupArtifactMessages.get(artifact.id);
    if (!message) continue;
    pushInto(
      contentHits,
      {
        kind: "file",
        groupId: artifact.groupId,
        groupName: artifact.group.name,
        title: artifact.name,
        snippet: `${artifact.mimeType} · ${artifact.size} bytes`,
        artifactId: artifact.id,
        messageId: message.id,
        seq: message.seq,
      },
      contentBudget,
    );
  }

  const routines = await prisma.routine.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      internal: null,
      OR: [
        { name: { contains: query, mode: "insensitive" } },
        { prompt: { contains: query, mode: "insensitive" } },
      ],
      // A routine on a bot no longer shared with its creator goes with their hidden thread.
      bot: {
        OR: [
          { userId: actor.userId, archivedAt: null },
          sharedWithFilter(actor.userId, actor.spaceId),
        ],
      },
    },
    include: { bot: { select: { name: true } } },
    take: SEARCH_LIMIT,
  });
  for (const routine of routines) {
    pushInto(
      contentHits,
      {
        kind: "routine",
        botId: routine.botId,
        botName: routine.bot.name,
        title: routine.name,
        snippet: snippetAroundMatch(routine.prompt, query),
        routineId: routine.id,
      },
      contentBudget,
    );
  }

  // Preview cards are cut out of the JSON before the match: a page title must not take a result slot.
  const pattern = `%${query}%`;
  const messageRows = await shownMatches(
    prisma,
    (offset) => prisma.$queryRaw<
      Array<EntryColumns & { threadId: string; botId: string; botName: string }>
    >`
    SELECT ${ENTRY_COLUMNS}, t.id AS "threadId", b.id AS "botId", b.name AS "botName"
    ${botMessages(actor.userId, sharedBotIds)}
      AND t."spaceId" = ${actor.spaceId}
      AND jsonb_path_query_array(e.payload -> 'blocks', ${SEARCHABLE_BLOCKS}::jsonpath)::text ILIKE ${pattern}
      AND ${ENTRY_ON_CHAIN}
    ORDER BY e."createdAt" DESC, e.id
    LIMIT ${SEARCH_LIMIT} OFFSET ${offset}
  `,
  );

  for (const row of messageRows) {
    pushMessageHits(blocksOfRow(row), {
      botId: row.botId,
      botName: row.botName,
      messageId: row.id,
      seq: row.seq,
      query,
      push: (hit) => pushInto(contentHits, hit, contentBudget),
    });
  }

  const groupMessageRows = await shownMatches(
    prisma,
    (offset) => prisma.$queryRaw<
      Array<EntryColumns & { threadId: string; groupId: string; groupName: string }>
    >`
    SELECT ${ENTRY_COLUMNS}, t.id AS "threadId", g.id AS "groupId", g.name AS "groupName"
    FROM session_entries e
    INNER JOIN sessions s ON s.id = e."sessionId" AND s.kind = 'thread'
    INNER JOIN threads t ON t.id = s."threadId"
    INNER JOIN chat_groups g ON g.id = t."groupId"
    WHERE t."spaceId" = ${actor.spaceId}
      AND ${groupPersonSql(actor.userId, Prisma.sql`g.id`)}
      AND e.type IN ${MESSAGE_ENTRY_TYPES}
      AND jsonb_path_query_array(e.payload -> 'blocks', ${SEARCHABLE_BLOCKS}::jsonpath)::text ILIKE ${pattern}
      AND ${ENTRY_ON_CHAIN}
    ORDER BY e."createdAt" DESC, e.id
    LIMIT ${SEARCH_LIMIT} OFFSET ${offset}
  `,
    { viewerId: actor.userId, query },
  );

  for (const row of groupMessageRows) {
    pushMessageHits(blocksOfRow(row), {
      groupId: row.groupId,
      groupName: row.groupName,
      messageId: row.id,
      seq: row.seq,
      query,
      push: (hit) => pushInto(contentHits, hit, contentBudget),
    });
  }

  return [...conversationHits, ...contentHits].slice(0, SEARCH_LIMIT);
}

function pushMessageHits(
  blocks: MessageBlock[],
  ctx: {
    botId?: string;
    botName?: string;
    groupId?: string;
    groupName?: string;
    messageId: string;
    seq: number;
    query: string;
    push: (hit: SearchHit) => void;
  },
) {
  // Discriminate on groupId (not name): empty group names must still target the group.
  const destination = ctx.groupId
    ? { groupId: ctx.groupId, groupName: ctx.groupName ?? "" }
    : { botId: ctx.botId!, botName: ctx.botName! };
  const title = ctx.groupId ? (ctx.groupName ?? "") : (ctx.botName ?? "");
  let messageHit = false;
  for (const block of blocks) {
    if (block.kind !== "text") continue;
    const text = block.text;
    if (matchesSearchQuery(ctx.query, text)) {
      ctx.push({
        kind: "message",
        ...destination,
        title,
        snippet: snippetAroundMatch(text, ctx.query),
        messageId: ctx.messageId,
        seq: ctx.seq,
      });
      messageHit = true;
    }
    for (const url of extractLinksFromText(text)) {
      if (matchesSearchQuery(ctx.query, url)) {
        ctx.push({
          kind: "link",
          ...destination,
          title: url,
          snippet: snippetAroundMatch(text, ctx.query),
          messageId: ctx.messageId,
          seq: ctx.seq,
          url,
        });
      }
    }
  }
  // A link's card or mention holds page content (title, image id), not anything anyone wrote.
  const searchable = blocks.filter((block) => !LINK_BLOCK_KINDS.has(block.kind));
  if (!messageHit && matchesSearchQuery(ctx.query, JSON.stringify(searchable))) {
    ctx.push({
      kind: "message",
      ...destination,
      title,
      snippet: ctx.query,
      messageId: ctx.messageId,
      seq: ctx.seq,
    });
  }
}
