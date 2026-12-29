import type { MessageBlock } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listLibraryArtifacts } from "../../../apps/api/src/search.ts";
import type { ThreadDb } from "./thread-db.js";
import { openThreadDb } from "./thread-db.js";

const actor = { spaceId: "space-1", userId: "user-1" };

const fileBlock = (artifactId: string): MessageBlock => ({
  kind: "file",
  artifactId,
  name: `${artifactId}.txt`,
  mimeType: "text/plain",
  size: 1,
});

describe("the message a Library file opens", () => {
  let db: ThreadDb;
  beforeAll(async () => {
    db = await openThreadDb();
  }, 60_000);
  afterAll(() => db.close());

  const seedFiles = (botId: string, ids: string[]) =>
    db.prisma.artifact.createMany({
      data: ids.map((id) => ({
        id,
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        runId: `run-${botId}`,
        name: `${id}.txt`,
        mimeType: "text/plain",
        size: 1,
        hash: id,
        storageKey: id,
      })),
    });

  it("is the newest one in the file's own thread that shows it, not one that names its id", async () => {
    await db.seedThread({ id: "trip", botId: "bot-1" });
    await db.seedThread({ id: "elsewhere", botId: "bot-2" });
    const ids = ["trip-widget", "trip-image", "trip-file"];
    await seedFiles("bot-1", ids);
    const [widget, image, file] = ids as [string, string, string];
    await db.seedMessage({
      id: "shown",
      threadId: "trip",
      blocks: [
        { kind: "text", text: "Here they are." },
        { kind: "widget", title: "Trip", artifactId: widget },
        { kind: "image", artifactId: image, mimeType: "image/png", name: "map.png" },
        fileBlock(file),
      ],
    });
    await db.seedMessage({
      id: "named",
      threadId: "trip",
      blocks: [{ kind: "text", text: `Attached ${ids.join(", ")}.` }],
    });
    await db.seedMessage({ id: "copied", threadId: "elsewhere", blocks: ids.map(fileBlock) });

    const listed = await listLibraryArtifacts(db.prisma, actor);
    expect(Object.fromEntries(listed.map((entry) => [entry.id, entry.messageId]))).toEqual({
      [widget]: "shown",
      [image]: "shown",
      [file]: "shown",
    });
  });

  it("is found in one read of the thread, however many files the thread holds", async () => {
    await db.seedThread({ id: "long", botId: "bot-3" });
    const ids = Array.from({ length: 20 }, (_, index) => `long-${index}`);
    await seedFiles("bot-3", ids);
    const messages = 100;
    for (let index = 0; index < messages; index++) {
      const id = ids[index];
      await db.seedMessage({
        id: `long-message-${index}`,
        threadId: "long",
        blocks: id ? [fileBlock(id)] : [{ kind: "text", text: "Noted." }],
      });
    }

    const rowsRead = await db.prisma.$transaction(async (tx) => {
      const read = async () => {
        const [stats] = await tx.$queryRaw<[{ rows: number }]>`
          SELECT (seq_tup_read + coalesce(idx_tup_fetch, 0))::int AS rows
          FROM pg_stat_xact_user_tables WHERE relname = 'session_entries'`;
        return stats.rows;
      };
      const before = await read();
      const listed = await listLibraryArtifacts(tx as PrismaClient, actor);
      expect(listed.map((entry) => entry.id)).toEqual(expect.arrayContaining(ids));
      return (await read()) - before;
    });
    expect(rowsRead).toBeGreaterThanOrEqual(messages);
    // One read per file would be 20 times the thread.
    expect(rowsRead).toBeLessThan(messages * 5);
  });
});
