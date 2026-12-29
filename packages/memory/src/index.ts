import type {
  AdapterContext,
  MarkdownReadRequest,
  MemoryCommitRequest,
  MemoryExportRequest,
  MemoryReadRequest,
  MemoryRevision,
  MemorySearchRequest,
  MemorySearchResult,
  MemorySnapshot,
  MemoryStore,
  PortableFile,
  SaveMemoryRequest,
} from "@tangow/adapter-kit";
import { ABOUT_YOU, MemoryEditError } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import {
  activeFact,
  activeMemories,
  activeMemory,
  channelPersonMessage,
  deleteActiveMemory,
  ENTRY_ON_CHAIN,
  lockGroupMemory,
  memoryLevel,
  Prisma,
  withTransactionRetry,
} from "@tangow/db";
import { editableMemory, factKey, lockFacts, requireMemorySpace, saveFact } from "./facts.js";

function memoryLocation(request: MarkdownReadRequest, context: AdapterContext) {
  if (request.acrossSpaces) {
    return {
      userId: context.userId,
      spaceId: null,
      botId: null,
      scope: ABOUT_YOU.scope,
      path: ABOUT_YOU.path,
    };
  }
  return {
    userId: context.userId,
    spaceId: context.spaceId,
    scope: request.scope,
    botId: request.botId,
    path: request.path,
  };
}

import { writeRevision } from "./revision.js";

export { removedMemories, restoreMemory } from "./facts.js";
export { tidyMemory, writeNightMemory } from "./night.js";

export class MarkdownMemoryStore implements MemoryStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly remoteBot?: (
      tx: Prisma.TransactionClient,
      userId: string,
      botId: string,
    ) => Promise<boolean>,
  ) {}

  describe() {
    return {
      id: "markdown",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { search: true, revisions: true, markdownPortable: true },
    };
  }

  async read(request: MemoryReadRequest, context: AdapterContext): Promise<MemorySnapshot> {
    if (request.scope === "group") {
      const memories = await this.prisma.memory.findMany({
        where: {
          ...activeMemories(context, request),
          group: {
            archivedAt: null,
            people: { some: { userId: context.userId } },
            members: { some: { botId: request.botId } },
            space: { deletingAt: null, memberships: { some: { userId: context.userId } } },
          },
        },
        select: { id: true, text: true, createdAt: true, seenIn: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return { documents: [], memories };
    }
    const target =
      request.scope === "user"
        ? { scope: request.acrossSpaces ? ("user" as const) : ("space" as const) }
        : request.botId
          ? { scope: request.scope, botId: request.botId }
          : null;
    const [documents, memories] = await Promise.all([
      this.prisma.memoryDocument.findMany({
        where: memoryLocation(request, context),
        orderBy: [{ updatedAt: "desc" }, { path: "asc" }],
      }),
      target
        ? this.prisma.memory.findMany({
            where: activeMemories(context, target),
            select: { id: true, text: true, createdAt: true, seenIn: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          })
        : [],
    ]);
    return {
      memories,
      documents: documents.map((doc) => ({
        id: doc.id,
        path: doc.path,
        content: doc.content,
        revision: doc.revision,
        updatedAt: doc.updatedAt.toISOString(),
      })),
    };
  }

  async search(
    request: MemorySearchRequest,
    context: AdapterContext,
  ): Promise<MemorySearchResult[]> {
    const documents = await this.prisma.memoryDocument.findMany({
      where: {
        spaceId: context.spaceId,
        userId: context.userId,
        ...(request.scope === "all" ? {} : { scope: request.scope }),
        ...(request.botId ? { botId: request.botId } : {}),
      },
    });
    const q = request.query.toLowerCase();
    return documents
      .filter((doc) => doc.content.toLowerCase().includes(q) || doc.path.toLowerCase().includes(q))
      .map((doc) => ({
        path: doc.path,
        snippet: snippet(doc.content, q),
        score: 1,
      }));
  }

  private async correction(
    tx: Prisma.TransactionClient,
    context: AdapterContext,
    edit: NonNullable<SaveMemoryRequest["replaces"]>,
    groupId?: string,
  ) {
    if (groupId) return editableMemory(tx, context, edit, undefined, groupId);
    const { userId } = context;
    const other =
      edit.otherBots && edit.personal === "user"
        ? await tx.memory.findFirst({
            where: { id: edit.id, userId, botId: { not: edit.botId } },
            select: { botId: true, spaceId: true },
          })
        : null;
    if (!other?.botId || !other.spaceId) return editableMemory(tx, context, edit);
    const { botId, spaceId } = other;
    await requireMemorySpace(tx, userId, spaceId);
    const allowed = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM bots b JOIN "user" u ON u.id = b."userId"
      WHERE b.id = ${botId} AND b."spaceId" = ${spaceId} AND b."userId" = ${userId}
        AND b.visibility = 'private' AND b."archivedAt" IS NULL AND u."primaryBotId" = ${edit.botId}
      FOR SHARE`;
    if (!allowed.length || !(await this.remoteBot?.(tx, userId, botId)))
      throw new MemoryEditError();
    if (!edit.keepLevel)
      throw new MemoryEditError(
        undefined,
        "Omit about and space when correcting another bot’s memory.",
      );
    return editableMemory(
      tx,
      { userId, spaceId },
      { ...edit, botId, team: false, personal: false },
    );
  }

  async save(request: SaveMemoryRequest, context: AdapterContext) {
    return this.prisma.$transaction(async (tx) => {
      const { replaces, text } = request;
      const groupId = request.scope === "group" ? request.groupId : undefined;
      const channel = groupId ?? request.sourceGroupId;
      if (channel && !(await lockGroupMemory(tx, context, channel, !groupId)))
        throw new MemoryEditError();
      const old = replaces ? await this.correction(tx, context, replaces, groupId) : undefined;
      const spaceId = request.scope === "space" ? request.spaceId : undefined;
      if (spaceId !== undefined) await requireMemorySpace(tx, context.userId, spaceId);
      const target =
        old && replaces?.keepLevel
          ? old
          : activeMemories(
              { userId: context.userId, spaceId: spaceId ?? context.spaceId },
              request,
            );
      const key = factKey(target, text);
      await lockFacts(tx, old ? [key, factKey(old, old.text)] : [key]);
      const night = request.scope === "group" ? request.night : undefined;
      let createdAt: Date | undefined;
      if (night) {
        const [proof] = await tx.$queryRaw<{ createdAt: Date }[]>`
          SELECT e."createdAt" FROM session_entries e JOIN threads t ON t."sessionId" = e."sessionId"
          JOIN chat_groups g ON g.id = t."groupId" JOIN "user" u ON u.id = g."userId"
          WHERE t.id = ${request.sourceThreadId} AND g.id = ${groupId}
            AND u.id = ${context.userId} AND u."dreamOn"
            AND e.id = ${request.sourceMessageId} AND e.seq <= ${night.through}
            AND ${channelPersonMessage} AND ${ENTRY_ON_CHAIN}`;
        if (!proof) throw new MemoryEditError();
        createdAt = proof.createdAt;
      }
      const saved = await saveFact(tx, key, request, createdAt);
      if (createdAt && !saved.created) {
        const { sourceThreadId, sourceMessageId } = request;
        await tx.memory.updateMany({
          where: { id: saved.id, createdAt: { lt: createdAt } },
          data: { createdAt, sourceThreadId, sourceMessageId },
        });
      }
      if (night?.replaces) {
        const ids = [...new Set(night.replaces)].filter((id) => id !== saved.id);
        const { count } = await tx.memory.updateMany({
          where: {
            ...activeMemories(context, request),
            id: { in: ids },
            createdAt: { lte: createdAt },
          },
          data: { replacedById: saved.id },
        });
        if (count !== ids.length) throw new MemoryEditError();
      }
      const scope = memoryLevel(key);
      const result = { id: saved.id, scope, spaceId: key.spaceId } as const;
      if (!old || !replaces) return result;
      if (old.id !== saved.id) {
        // Only versions with the same audience share a history. Moving also requires delete rights.
        const { count } =
          scope === memoryLevel(old) && key.spaceId === old.spaceId
            ? await tx.memory.updateMany({
                where: { id: old.id, ...activeFact(groupId) },
                data: { replacedById: saved.id },
              })
            : await deleteActiveMemory(
                tx,
                { userId: context.userId, spaceId: old.spaceId ?? context.spaceId },
                old.id,
              );
        if (!count) {
          await this.correction(tx, context, replaces, groupId);
          throw new MemoryEditError();
        }
      }
      const otherBot = key.botId && key.botId !== replaces.botId;
      if (otherBot && request.sourceMessageId) {
        // The first save prompted this correction. Keep any record with its own history.
        await tx.memory.deleteMany({
          where: {
            ...activeMemory,
            id: { not: saved.id },
            userId: context.userId,
            sourceMessageId: request.sourceMessageId,
            text,
            OR: [{ botId: replaces.botId }, { botId: null }],
            replaces: { none: {} },
          },
        });
      }
      return { ...result, replaced: old.text, ...(otherBot && { otherBot }) };
    });
  }

  async commit(request: MemoryCommitRequest, context: AdapterContext): Promise<MemoryRevision> {
    const location = memoryLocation(request, context);
    const key = { ...location, botId: location.botId ?? null, path: location.path ?? request.path };
    // A save replaces the current content and appends its history atomically.
    // Conflicts retry the whole transaction so revision numbers use fresh state.
    // An append resolves its content from the same fresh read, so a retried attempt adds
    // to the winner's document instead of overwriting it.
    return withTransactionRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.memoryDocument.findFirst({ where: key });
          return writeRevision(tx, existing, request, key);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async *exportMarkdown(
    request: MemoryExportRequest,
    context: AdapterContext,
  ): AsyncIterable<PortableFile> {
    const snapshot = await this.read(
      { scope: request.scope === "all" ? "user" : request.scope, botId: request.botId },
      context,
    );
    for (const doc of snapshot.documents) {
      yield { path: doc.path, content: new TextEncoder().encode(doc.content) };
    }
  }

  async importMarkdown(
    files: AsyncIterable<PortableFile>,
    context: AdapterContext,
  ): Promise<MemoryRevision> {
    let last: MemoryRevision | undefined;
    for await (const file of files) {
      last = await this.commit(
        {
          scope: "user",
          path: file.path,
          content: new TextDecoder().decode(file.content),
        },
        context,
      );
    }
    if (!last) throw new Error("No memory files to import");
    return last;
  }
}

function snippet(content: string, q: string): string {
  const idx = content.toLowerCase().indexOf(q);
  if (idx < 0) return content.slice(0, 140);
  return content.slice(Math.max(0, idx - 40), idx + q.length + 80);
}

export { dismissObservation, writeInsight, writeJournal } from "./observations.js";
