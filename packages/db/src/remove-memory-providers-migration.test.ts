import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const MIGRATION = "20261226010000_remove_memory_providers";

it("deletes only keys linked to memory configurations across spaces", async () => {
  const database = await openPgliteDatabase(async (pg) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < MIGRATION)) await applyMigration(pg, name);
    await pg.exec(`
      INSERT INTO "user" (id, name, email, "updatedAt")
        VALUES ('user', 'Test', 'user@example.test', now());
      INSERT INTO organization (id, name, slug, "createdAt") VALUES ('org', 'Test', 'test', now());
      INSERT INTO spaces (id, "organizationId", name)
        VALUES ('one', 'org', 'One'), ('two', 'org', 'Two');
      INSERT INTO secrets (id, "userId", "spaceId", kind, ciphertext) VALUES
        ('first', 'user', 'one', 'memory-provider', 'a'),
        ('second', 'user', 'two', 'memory-provider', 'b'),
        ('unlinked', 'user', 'one', 'memory-provider', 'c'),
        ('decision', 'user', 'two', 'decision-provider', 'd'),
        ('model', 'user', NULL, 'model', 'e');
      INSERT INTO space_memory_configs (id, "spaceId", "userId", provider, settings, "secretId", "updatedAt") VALUES
        ('config1', 'one', 'user', 'supermemory', '{}', 'first', now()),
        ('config2', 'two', 'user', 'serenity', '{}', 'second', now());
    `);
    for (const name of names.filter((name) => name >= MIGRATION)) await applyMigration(pg, name);
  });
  try {
    expect(
      await database.prisma.secret.findMany({
        select: { id: true, ciphertext: true },
        orderBy: { id: "asc" },
      }),
    ).toEqual([
      { id: "decision", ciphertext: "d" },
      { id: "model", ciphertext: "e" },
      { id: "unlinked", ciphertext: "c" },
    ]);
  } finally {
    await database.close();
  }
}, 60_000);
