import { describe, expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const MIGRATION = "20261213010000_section_icons";

describe("section icons migration", () => {
  it("gives each person's existing sections distinct icons in display order, wrapping after eight", async () => {
    const database = await openPgliteDatabase(async (pglite) => {
      const names = await migrationNames();
      for (const name of names.filter((name) => name < MIGRATION)) {
        await applyMigration(pglite, name);
      }
      const sections = Array.from({ length: 10 }, (_, index) => {
        // Position ties are broken by creation date, then id.
        const position = index < 2 ? 0 : index;
        const created = `2026-12-0${index < 2 ? 2 - index : 3}`;
        return `('a${index}', 'space', 'ann', 'A${index}', ${position}, '${created}', '2026-12-12')`;
      });
      await pglite.exec(`
        INSERT INTO "user" (id, name, email, "updatedAt")
          VALUES ('ann', 'Ann', 'ann@example.test', '2026-12-01'),
            ('ben', 'Ben', 'ben@example.test', '2026-12-01');
        INSERT INTO organization (id, name, slug, "createdAt")
          VALUES ('org', 'Org', 'org', '2026-12-01');
        INSERT INTO spaces (id, "organizationId", name)
          VALUES ('space', 'org', 'Space'), ('other', 'org', 'Other');
        INSERT INTO bot_sections (id, "spaceId", "userId", name, position, "createdAt", "updatedAt")
          VALUES ${sections.join(",")},
            ('b0', 'space', 'ben', 'B0', 5, '2026-12-01', '2026-12-12'),
            ('o0', 'other', 'ann', 'O0', 5, '2026-12-01', '2026-12-12');
      `);
      for (const name of names.filter((name) => name >= MIGRATION)) {
        await applyMigration(pglite, name);
      }
    });
    try {
      const rows = await database.prisma.botSection.findMany({ select: { id: true, icon: true } });
      const icon = (id: string) => rows.find((row) => row.id === id)?.icon;
      // a1 was created before a0 at the same position, so it comes first.
      expect(icon("a1")).toBe("briefcase");
      expect(icon("a0")).toBe("house");
      expect(icon("a2")).toBe("beanies");
      expect(icon("a7")).toBe("clay");
      expect(icon("a8")).toBe("briefcase");
      expect(icon("a9")).toBe("house");
      // Another person and another space count from the start.
      expect(icon("b0")).toBe("briefcase");
      expect(icon("o0")).toBe("briefcase");
    } finally {
      await database.close();
    }
  }, 60_000);
});
