import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

it("keeps the existing widget and its history as the person's default", async () => {
  const database = await openPgliteDatabase(async (pg) => {
    for (const migration of await migrationNames()) {
      if (migration === "20261230000000_home_widget_choices") {
        await pg.exec(`
          INSERT INTO "user" (id, name, email, "updatedAt") VALUES ('person', 'Test', 'test@example.test', now());
          INSERT INTO home_widgets (id, "userId") VALUES ('original', 'person');
          INSERT INTO home_widget_versions ("widgetId", input, frames, format, "setAt")
            VALUES ('original', '{"layout":null}', '[]', 1, now());
        `);
      }
      await applyMigration(pg, migration);
    }
  });
  try {
    expect(
      await database.prisma.homeWidget.findUnique({
        where: { defaultOf: "person" },
        include: { versions: true },
      }),
    ).toMatchObject({
      id: "original",
      title: null,
      botId: null,
      spaceId: null,
      versions: [{ input: { layout: null } }],
    });
  } finally {
    await database.close();
  }
}, 60_000);
