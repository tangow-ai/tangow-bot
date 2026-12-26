import { randomInt } from "node:crypto";
import type {
  AdapterContext,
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
import { ABOUT_YOU, MemoryConflictError } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { activeMemories, Prisma, withTransactionRetry } from "@tangow/db";

function memoryLocation(request: MemoryReadRequest, context: AdapterContext) {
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

export class MarkdownMemoryStore implements MemoryStore {
  constructor(private readonly prisma: PrismaClient) {}

  describe() {
    return {
      id: "markdown",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { search: true, revisions: true, markdownPortable: true },
    };
  }

  async read(request: MemoryReadRequest, context: AdapterContext): Promise<MemorySnapshot> {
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
            select: { text: true, createdAt: true },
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

  async save(request: SaveMemoryRequest, context: AdapterContext) {
    const { text, sourceThreadId, sourceMessageId } = request;
    const key = { ...activeMemories(context, request), text };
    return this.prisma.$transaction(async (tx) => {
      // Serialize only identical facts at the same level. Different facts can be saved in parallel.
      const lock = `memory:${JSON.stringify(key)}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const existing = await tx.memory.findFirst({ where: key });
      if (existing) {
        // Only another message from the person confirms the fact again. A
        // compaction pass can rediscover an older fact in the same transcript.
        if (!sourceMessageId || existing.sourceMessageId === sourceMessageId) return existing;
        return tx.memory.update({
          where: { id: existing.id },
          data: { createdAt: new Date(), sourceMessageId, sourceThreadId },
        });
      }
      // The primary key is the only unique constraint. Retry a short id collision.
      for (;;) {
        const id = randomInt(36 ** 8)
          .toString(36)
          .padStart(8, "0");
        const [saved] = await tx.memory.createManyAndReturn({
          data: [{ ...key, id, sourceThreadId, sourceMessageId }],
          skipDuplicates: true,
        });
        if (saved) return saved;
      }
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
          if (
            request.expectedRevision !== undefined &&
            request.expectedRevision !== existing?.revision
          ) {
            throw new MemoryConflictError();
          }
          const content =
            request.mode === "append"
              ? appendToDocument(existing?.content ?? "", request.content)
              : request.content;
          const doc = existing
            ? await tx.memoryDocument.update({
                where: { id: existing.id },
                data: { content, revision: existing.revision + 1 },
              })
            : await tx.memoryDocument.create({
                data: { ...key, content },
              });
          await tx.memoryRevision.create({
            data: {
              documentId: doc.id,
              revision: doc.revision,
              content,
              sourceRunId: request.sourceRunId,
              sourceThreadId: request.sourceThreadId,
            },
          });
          return { id: doc.id, path: doc.path, revision: doc.revision, content: doc.content };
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

/** Keeps exactly one newline between what the document already holds and the addition. */
function appendToDocument(existing: string, addition: string): string {
  if (!existing) return addition;
  return existing.endsWith("\n") ? `${existing}${addition}` : `${existing}\n${addition}`;
}

function snippet(content: string, q: string): string {
  const idx = content.toLowerCase().indexOf(q);
  if (idx < 0) return content.slice(0, 140);
  return content.slice(Math.max(0, idx - 40), idx + q.length + 80);
}
