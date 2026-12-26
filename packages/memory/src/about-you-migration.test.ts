import { ABOUT_YOU } from "@tangow/adapter-kit";
import { applyMigration, migrationNames, openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it } from "vitest";
import { MarkdownMemoryStore } from "./index.js";

const migration = "20261226020000_about_you_memory";

it("keeps duplicate legacy documents in their space and only About you after deleting it", async () => {
  const database = await openPgliteDatabase(async (pg) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < migration)) await applyMigration(pg, name);
    await pg.exec(`
      INSERT INTO organization (id, name, slug, "createdAt") VALUES ('org', 'Test', 'test', now());
      INSERT INTO spaces (id, "organizationId", name) VALUES ('one', 'org', 'One'), ('two', 'org', 'Two');
      INSERT INTO memory_documents (id, "spaceId", "userId", scope, path, content, "updatedAt") VALUES
        ('a', 'one', 'person', 'user', 'MEMORY.md', 'First', now()),
        ('b', 'one', 'person', 'user', 'MEMORY.md', 'Second', now());
    `);
    for (const name of names.filter((name) => name >= migration)) await applyMigration(pg, name);
  });
  const { prisma } = database;
  try {
    const store = new MarkdownMemoryStore(prisma);
    const context = {
      spaceId: "one",
      userId: "person",
      operationId: "save",
      traceId: "save",
      signal: new AbortController().signal,
    };
    const legacy = await store.read({ scope: "user" }, context);
    expect(legacy.documents.map((doc) => doc.content).sort()).toEqual(["First", "Second"]);
    expect((await store.read(ABOUT_YOU, context)).documents).toEqual([]);

    await store.commit({ ...ABOUT_YOU, content: "Use metric units" }, context);
    await prisma.space.delete({ where: { id: "one" } });
    const files = [];
    for await (const file of store.exportMarkdown(
      { scope: "user" },
      { ...context, spaceId: "two" },
    )) {
      files.push(file);
    }
    expect(files).toEqual([
      { path: "About you.md", content: new TextEncoder().encode("Use metric units") },
    ]);
  } finally {
    await database.close();
  }
}, 60_000);
