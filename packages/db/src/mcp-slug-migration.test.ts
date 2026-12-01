import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const MIGRATION = "20261201120000_mcp_slug_single_dash";

it("collapses a slug's double dashes, numbering a taken one, and moves its tool rules along, once", async () => {
  const database = await openPgliteDatabase(async (pglite) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < MIGRATION)) {
      await applyMigration(pglite, name);
    }
    await pglite.exec(`
      INSERT INTO "user" (id, name, email, "updatedAt")
        VALUES ('me', 'Me', 'me@example.test', '2026-12-01');
      INSERT INTO organization (id, name, slug, "createdAt")
        VALUES ('org', 'Org', 'org', '2026-12-01');
      INSERT INTO spaces (id, "organizationId", name) VALUES ('space', 'org', 'Space');
      INSERT INTO mcp_servers (id, "spaceId", "userId", slug, name, transport, "updatedAt")
        VALUES ('taken', 'space', 'me', 'linear-work', 'Linear', 'streamable_http', '2026-12-01'),
          ('dashed', 'space', 'me', 'linear--work', 'Linear', 'streamable_http', '2026-12-01'),
          ('spaced', 'space', 'me', 'notion---personal', 'Notion', 'streamable_http', '2026-12-01');
      INSERT INTO action_approval_rules (id, "spaceId", "createdByUserId", effect, "matchKind", "matchValue")
        VALUES ('kept', 'space', 'me', 'always_allow', 'tool', 'mcp__linear-work__create'),
          ('already', 'space', 'me', 'always_allow', 'tool', 'mcp__notion-personal__search'),
          ('merged', 'space', 'me', 'always_allow', 'tool', 'mcp__notion---personal__search'),
          ('moved', 'space', 'me', 'require_approval', 'tool', 'mcp__notion---personal__search'),
          ('numbered', 'space', 'me', 'require_approval', 'tool', 'mcp__linear--work__create');
    `);
    for (const name of names.filter((name) => name >= MIGRATION)) {
      await applyMigration(pglite, name);
    }
  });
  try {
    const { prisma } = database;
    expect(
      await prisma.mcpServer.findMany({ select: { id: true, slug: true }, orderBy: { id: "asc" } }),
    ).toEqual([
      { id: "dashed", slug: "linear-work-2" },
      { id: "spaced", slug: "notion-personal" },
      { id: "taken", slug: "linear-work" },
    ]);
    expect(
      await prisma.actionApprovalRule.findMany({
        select: { id: true, matchValue: true },
        orderBy: { id: "asc" },
      }),
    ).toEqual([
      { id: "already", matchValue: "mcp__notion-personal__search" },
      { id: "kept", matchValue: "mcp__linear-work__create" },
      { id: "moved", matchValue: "mcp__notion-personal__search" },
      { id: "numbered", matchValue: "mcp__linear-work-2__create" },
    ]);
  } finally {
    await database.close();
  }
}, 60_000);
