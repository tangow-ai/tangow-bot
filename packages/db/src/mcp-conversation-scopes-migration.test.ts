import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const MIGRATION = "20261229040000_mcp_conversation_scopes";

it("lets the resource and the clients registered before ask for a conversation, and grants nothing", async () => {
  const database = await openPgliteDatabase(async (pglite) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < MIGRATION)) await applyMigration(pglite, name);
    await pglite.exec(`
      INSERT INTO "oauthResource" (id, identifier, name, "allowedScopes", "createdAt", "updatedAt")
        VALUES ('r', 'https://tangow.example.test/mcp', 'MCP',
          ARRAY['offline_access', 'tangow:configure'], '2026-12-01', '2026-12-01');
      INSERT INTO "oauthClient" (id, "clientId", scopes, "redirectUris")
        VALUES ('c', 'client', ARRAY['offline_access', 'tangow:configure'], ARRAY[]::text[]),
          ('n', 'narrow', ARRAY['offline_access'], ARRAY[]::text[]);
      INSERT INTO "user" (id, name, email, "updatedAt")
        VALUES ('ann', 'Ann', 'ann@example.test', '2026-12-01');
      INSERT INTO "oauthAccessToken" (id, token, "clientId", "userId", scopes, "expiresAt", "createdAt")
        VALUES ('t', 'digest', 'client', 'ann', ARRAY['offline_access', 'tangow:configure'], '2027-01-01', '2026-12-01');
    `);
    for (const name of names.filter((name) => name >= MIGRATION))
      await applyMigration(pglite, name);
  });
  try {
    const { prisma } = database;
    const every = ["offline_access", "tangow:configure", "tangow:read", "tangow:chat"];
    expect((await prisma.oauthResource.findFirstOrThrow()).allowedScopes).toEqual(every);
    const clients = await prisma.oauthClient.findMany({ orderBy: { id: "asc" } });
    expect(clients.map((client) => client.scopes)).toEqual([every, ["offline_access"]]);
    expect((await prisma.oauthAccessToken.findFirstOrThrow()).scopes).toEqual(every.slice(0, 2));
  } finally {
    await database.close();
  }
}, 60_000);
