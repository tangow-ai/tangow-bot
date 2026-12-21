import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const migration = "20261212010000_migrate_claude_choices";

it("moves only direct Anthropic choices to the CLI and preserves gateway Claude on Pi", async () => {
  const database = await openPgliteDatabase(async (db) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < migration)) await applyMigration(db, name);
    await db.exec(`
      INSERT INTO "user" (id, name, email, "updatedAt") VALUES
        ('a','A','a@example.test',now()), ('b','B','b@example.test',now());
      INSERT INTO organization (id,name,slug,"createdAt") VALUES ('org','Org','org',now());
      INSERT INTO spaces (id,"organizationId",name) VALUES ('s','org','Space'), ('t','org','Other');
      INSERT INTO member (id,"organizationId","userId",role,"createdAt") VALUES
        ('a','org','a','owner',now()), ('b','org','b','member',now());
      INSERT INTO space_members (id,"spaceId","organizationId","userId","createdAt","modelAuto") VALUES
        ('a','s','org','a',now(),false), ('b','s','org','b',now(),false),
        ('c','t','org','a',now(),true);
      INSERT INTO user_model_credentials (id,"userId",provider,label,"secretId","updatedAt") VALUES
        ('ca','a','anthropic','Direct','sa',now()), ('cg','a','openrouter','Router','sg',now()), ('cb','b','openrouter','Router','sb',now());
      INSERT INTO space_model_preferences (id,"spaceId","userId","credentialId","modelId","isDefault","updatedAt") VALUES
        ('p1','s','a','ca','claude-opus-4-6',true,now()),
        ('p2','s','b','cb','anthropic/claude-opus-4.6',true,now()),
        ('p3','t','a','ca','claude-sonnet',true,now());
      INSERT INTO space_model_categories (id,"spaceId","userId","credentialId",category,"modelId","updatedAt") VALUES
        ('everyday','t','a','cg','everyday','anthropic/claude-sonnet',now()),
        ('retired','t','a','ca','complex','claude-opus-4-6',now()),
        ('fast','s','b','cb','fast','other',now()),('complex','s','b','cb','complex','anthropic/claude-sonnet',now());
      INSERT INTO bots (id,"spaceId","userId",name,color,"createdAt","updatedAt","modelProvider","modelId","thinkingLevel") VALUES
        ('first','s','b','First','#111111',now(),now(),'anthropic','claude-3-5-haiku','low'),
        ('second','s','a','Second','#111111',now(),now(),'openrouter','anthropic/claude-3-5-haiku','high');
    `);
    await applyMigration(db, migration);
    // A choice made after the original rollout, alongside a saved Pi fallback.
    await db.exec(`
      INSERT INTO space_members (id,"spaceId","organizationId","userId","createdAt","claudeCodeModel")
        VALUES ('d','t','org','b',now(),'auto');
      INSERT INTO space_model_preferences (id,"spaceId","userId","credentialId","modelId","isDefault","updatedAt")
        VALUES ('p4','t','b','cb','gateway-model',true,now());
    `);
    for (const name of names.filter((name) => name > migration)) await applyMigration(db, name);
  });
  try {
    const { prisma } = database;
    expect(
      await prisma.spaceMember.findMany({
        orderBy: { id: "asc" },
        select: { agentHarness: true, harnessModel: true, modelAuto: true },
      }),
    ).toEqual([
      { agentHarness: "claude-code", harnessModel: "opus", modelAuto: false },
      { agentHarness: "pi-native", harnessModel: null, modelAuto: false },
      { agentHarness: "pi-native", harnessModel: null, modelAuto: true },
      { agentHarness: "claude-code", harnessModel: null, modelAuto: true },
    ]);
    expect(
      await prisma.bot.findMany({
        orderBy: { id: "asc" },
        select: { modelProvider: true, modelId: true, thinkingLevel: true },
      }),
    ).toEqual([
      { modelProvider: "claude-code", modelId: "haiku", thinkingLevel: null },
      { modelProvider: "openrouter", modelId: "anthropic/claude-3-5-haiku", thinkingLevel: "high" },
    ]);
    expect(
      await prisma.spaceModelPreference.findMany({
        where: { isDefault: true },
        orderBy: { id: "asc" },
        select: { userId: true, modelId: true },
      }),
    ).toEqual([
      { userId: "b", modelId: "anthropic/claude-opus-4.6" },
      { userId: "b", modelId: "gateway-model" },
    ]);
    expect(
      await prisma.spaceModelCategory.findMany({
        orderBy: { category: "asc" },
        select: { id: true },
      }),
    ).toEqual([{ id: "complex" }, { id: "everyday" }, { id: "fast" }]);
    expect(await prisma.userModelCredential.count()).toBe(3);
  } finally {
    await database.close();
  }
}, 60_000);
