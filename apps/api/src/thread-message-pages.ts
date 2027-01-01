import type { SessionLog } from "@tangow/adapter-kit";
import type {
  EntryId,
  ProductEvent,
  SessionEntry,
  ThreadEntry,
  ThreadMessagePage,
} from "@tangow/contracts";
import { SessionId, toThreadEntry } from "@tangow/contracts";
import { appendedEntries, visibleEntries } from "@tangow/core";
import type { Prisma, PrismaClient } from "@tangow/db";
import { groupRunVisibility, hiddenPeerRunIds, loadPeerMessagePage } from "@tangow/db";

type ThreadDb = PrismaClient | Prisma.TransactionClient;
type PageLog = Pick<SessionLog<Prisma.TransactionClient>, "readPage" | "readAround">;

const THREAD_PAGE_SIZE = 200;

export async function threadSessionId(prisma: ThreadDb, threadId: string): Promise<SessionId> {
  const { sessionId } = await prisma.thread.findUniqueOrThrow({
    where: { id: threadId },
    select: { sessionId: true },
  });
  return SessionId.parse(sessionId);
}

function olderCursor(page: readonly SessionEntry[]): EntryId | null {
  const oldest = page[0];
  return oldest?.parentId ? oldest.id : null;
}

export async function withoutHiddenPeerRuns(
  prisma: ThreadDb,
  entries: readonly ThreadEntry[],
): Promise<ThreadEntry[]> {
  return threadEntriesForViewer(prisma, entries, undefined);
}

type RunVisibility = { hidden: boolean; own: boolean };
export type ThreadRunCache = Map<string, RunVisibility>;

async function loadRuns(
  prisma: ThreadDb,
  ids: string[],
  viewerId: string | undefined,
  cache: ThreadRunCache,
) {
  const missing = [...new Set(ids.filter((id) => !cache.has(id)))];
  if (!missing.length) return;
  const { hidden, own } =
    viewerId === undefined
      ? { hidden: await hiddenPeerRunIds(prisma, missing), own: new Set(missing) }
      : await groupRunVisibility(prisma, missing, viewerId);
  for (const id of missing) cache.set(id, { hidden: hidden.has(id), own: own.has(id) });
}

/** The group uses the recap as an end marker. Facts and helper messages are model context. */
function groupEntry(entry: ThreadEntry, own: boolean): ThreadEntry | null {
  switch (entry.type) {
    case "run.recap":
      if (entry.payload.recap.state === "missing") return entry;
      return {
        ...entry,
        payload: { ...entry.payload, recap: { state: "missing", reason: "absent" } },
      };
    case "helper.report": {
      const { helperId, profile, status } = entry.payload;
      return { ...entry, payload: { helperId, profile, status, report: "" } };
    }
    case "helper.question":
      return { ...entry, payload: { ...entry.payload, question: "" } };
  }
  if (own) return entry;
  switch (entry.type) {
    case "tool.call":
    case "tool.result":
    case "assistant.reasoning":
    case "subagent":
    case "harness.summary":
    case "harness.session":
      return null;
    case "bot.text":
    case "assistant.text": {
      const blocks = entry.payload.blocks.filter(
        (block) => block.kind !== "steps" && block.kind !== "reasoning",
      );
      if (blocks.length === entry.payload.blocks.length) return entry;
      return blocks.length ? { ...entry, payload: { ...entry.payload, blocks } } : null;
    }
    case "effect.requested":
      return { ...entry, payload: { ...entry.payload, proposal: {} } };
    case "effect.edited":
      return { ...entry, payload: { ...entry.payload, proposal: {} } };
    case "memory.revised":
      return { ...entry, payload: { ...entry.payload, facts: [] } };
    default:
      return entry;
  }
}

export async function threadEntriesForViewer(
  prisma: ThreadDb,
  entries: readonly ThreadEntry[],
  viewerId: string | undefined,
  {
    cache = new Map(),
    includePeerRuns = false,
  }: { cache?: ThreadRunCache; includePeerRuns?: boolean } = {},
): Promise<ThreadEntry[]> {
  if (viewerId === undefined && includePeerRuns) return [...entries];
  const ids = entries.flatMap((entry) => (entry.runId ? [entry.runId] : []));
  await loadRuns(prisma, ids, viewerId, cache);
  const hiddenPeerRunIds = new Set(ids.filter((id) => cache.get(id)?.hidden));
  const visible = includePeerRuns ? [...entries] : visibleEntries(entries, { hiddenPeerRunIds });
  if (viewerId === undefined) return visible;
  return visible.flatMap(
    (entry) => groupEntry(entry, !!entry.runId && cache.get(entry.runId)?.own === true) ?? [],
  );
}

/** Earlier clients reject an event, or fail to project a page, if any entry has an unknown type. */
export function clientEntries<T extends ThreadEntry>(entries: T[], widgetLines?: boolean): T[] {
  return entries.filter(
    (entry) =>
      entry.type !== "question.resolved" && (widgetLines || entry.type !== "home_widget.deleted"),
  );
}

export async function loadEntryPage(
  deps: { prisma: ThreadDb; sessionLog: PageLog },
  { threadId, sessionId, viewerId }: { threadId: string; sessionId: SessionId; viewerId?: string },
  query: {
    before?: EntryId;
    around?: { entryId: EntryId };
    includePeerRuns?: boolean;
    widgetLines?: boolean;
  },
): Promise<ThreadMessagePage> {
  const around = query.around
    ? await deps.sessionLog.readAround(
        sessionId,
        query.around.entryId,
        THREAD_PAGE_SIZE,
        deps.prisma,
      )
    : [];
  const page =
    around.length > 0
      ? around
      : await deps.sessionLog.readPage(
          sessionId,
          { before: query.around ? undefined : query.before, limit: THREAD_PAGE_SIZE },
          deps.prisma,
        );
  const entries = clientEntries(page, query.widgetLines).map(toThreadEntry);
  return {
    threadId,
    entries: await threadEntriesForViewer(deps.prisma, entries, viewerId, {
      includePeerRuns: query.includePeerRuns,
    }),
    olderCursor: olderCursor(page),
  };
}

export async function loadPeerPage(
  prisma: ThreadDb,
  { threadId, sessionId }: { threadId: string; sessionId: SessionId },
  { peerBotId, before }: { peerBotId: string; before?: EntryId },
): Promise<ThreadMessagePage> {
  const page = await loadPeerMessagePage(prisma, {
    sessionId,
    peerId: peerBotId,
    before,
    limit: THREAD_PAGE_SIZE,
  });
  return { threadId, entries: page.entries.map(toThreadEntry), olderCursor: page.olderCursor };
}

/** The session's chain oldest first, what every rewind and clear left, read a page at a time. */
export async function loadChain(
  log: Pick<PageLog, "readPage">,
  sessionId: SessionId,
  pageSize: number,
): Promise<ThreadEntry[]> {
  const pages: SessionEntry[][] = [];
  let before: EntryId | null = null;
  do {
    const page = await log.readPage(sessionId, { before: before ?? undefined, limit: pageSize });
    pages.unshift(page);
    before = olderCursor(page);
  } while (before);
  return pages.flat().map(toThreadEntry);
}

export async function forwardedThreadEvent(
  prisma: ThreadDb,
  event: ProductEvent,
  cache: ThreadRunCache,
  viewerId?: string,
  widgetLines?: boolean,
): Promise<ProductEvent | null> {
  if (event.type === "session.entry.appended") {
    const appended = appendedEntries(event);
    const entries = clientEntries(
      await threadEntriesForViewer(prisma, appended, viewerId, { cache }),
      widgetLines,
    );
    if (viewerId === undefined && entries.length === appended.length) return event;
    return entries.length ? { ...event, payload: { entries } } : null;
  }
  if (event.runId) await loadRuns(prisma, [event.runId], viewerId, cache);
  const run = event.runId ? cache.get(event.runId) : undefined;
  if (run?.hidden && !shouldForwardPeerThreadEvent(event)) return null;
  if (
    viewerId !== undefined &&
    !run?.own &&
    (event.type.startsWith("agent.") ||
      event.type === "effect.recorded" ||
      event.type === "effect.edited")
  ) {
    return null;
  }
  return event;
}

const FORWARDED_PEER_RUN_EVENTS: ReadonlySet<string> = new Set([
  "run.started",
  "run.completed",
  "run.failed",
  "run.cancelled",
  "computer.takeover.requested",
]);

export function shouldForwardPeerThreadEvent(event: { type: string }): boolean {
  return FORWARDED_PEER_RUN_EVENTS.has(event.type);
}
