import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

it("lets existing agents request chat without extending their grants", async () => {
  const migration = "20261231000000_mcp_chat";
  const database = await openPgliteDatabase(async (db) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < migration)) await applyMigration(db, name);
    await db.exec(`
      INSERT INTO "user" (id, name, email, "updatedAt") VALUES ('person','Person','person@example.test',now());
      INSERT INTO organization (id,name,slug,"createdAt") VALUES ('org','Org','org',now());
      INSERT INTO spaces (id,"organizationId",name) VALUES ('space','org','Space');
      INSERT INTO member (id,"organizationId","userId",role,"createdAt") VALUES ('member','org','person','member',now());
      INSERT INTO space_members (id,"spaceId","organizationId","userId","createdAt") VALUES ('membership','space','org','person',now());
      INSERT INTO "oauthResource" (id, identifier, name, "allowedScopes")
        VALUES ('resource','https://server.example.test/mcp','MCP','{tangow:memory,tangow:configure}');
      INSERT INTO "oauthClient" (id, "clientId", scopes) VALUES ('client','client','{tangow:memory}');
      INSERT INTO "oauthConsent" (id,"clientId","userId","referenceId",scopes,"createdAt","updatedAt")
        VALUES ('grant','client','person','space','{tangow:memory}',now(),now());
    `);
    for (const name of names.filter((name) => name >= migration)) await applyMigration(db, name);
  });
  try {
    const { prisma } = database;
    expect((await prisma.oauthConsent.findFirstOrThrow()).scopes).toEqual(["tangow:memory"]);
    expect((await prisma.oauthClient.findFirstOrThrow()).scopes).toEqual([
      "tangow:memory",
      "tangow:chat",
    ]);
    expect((await prisma.oauthResource.findFirstOrThrow()).allowedScopes).toEqual([
      "tangow:memory",
      "tangow:chat",
      "tangow:configure",
    ]);
  } finally {
    await database.close();
  }
}, 60000);
