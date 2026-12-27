import type { MemoryCommitRequest } from "@tangow/adapter-kit";
import { MemoryConflictError } from "@tangow/adapter-kit";
import type { MemoryDocument, Prisma } from "@tangow/db";

export async function writeRevision(
  tx: Prisma.TransactionClient,
  existing: MemoryDocument | null,
  request: Pick<
    MemoryCommitRequest,
    "content" | "expectedRevision" | "mode" | "sourceRunId" | "sourceThreadId"
  >,
  key: Pick<MemoryDocument, "userId" | "botId" | "spaceId" | "path" | "scope">,
) {
  if (request.expectedRevision !== undefined && request.expectedRevision !== existing?.revision) {
    throw new MemoryConflictError();
  }
  const content =
    request.mode === "append"
      ? appendToDocument(existing?.content ?? "", request.content)
      : request.content;
  const doc = existing
    ? await tx.memoryDocument.update({
        where: { id: existing.id, revision: existing.revision },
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
}

/** Keeps exactly one newline between what the document already holds and the addition. */
function appendToDocument(existing: string, addition: string): string {
  if (!existing) return addition;
  return existing.endsWith("\n") ? `${existing}${addition}` : `${existing}\n${addition}`;
}
