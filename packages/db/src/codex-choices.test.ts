import { expect, it } from "vitest";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const migration = "20261213000000_codex_harness_choices";

it("moves known ChatGPT choices to Codex and leaves Auto, other providers and unknown models on Pi", async () => {
  const database = await openPgliteDatabase(async (db) => {
    const names = await migrationNames();
    for (const name of names.filter((name) => name < migration)) await applyMigration(db, name);
    await db.exec(`
      INSERT INTO "user" (id, name, email, "updatedAt") VALUES
        ('a','A','a@example.test',now()), ('b','B','b@example.test',now());
      INSERT INTO organization (id,name,slug,"createdAt") VALUES ('org','Org','org',now());
      INSERT INTO spaces (id,"organizationId",name) VALUES ('s','org','Space'), ('t','org','Other'), ('u','org','Third');
      INSERT INTO member (id,"organizationId","userId",role,"createdAt") VALUES
        ('a','org','a','owner',now()), ('b','org','b','member',now());
      INSERT INTO space_members (id,"spaceId","organizationId","userId","createdAt","modelAuto") VALUES
        ('1','s','org','a',now(),false), ('2','t','org','a',now(),true),
        ('3','u','org','a',now(),false), ('4','s','org','b',now(),false);
      INSERT INTO user_model_credentials (id,"userId",provider,label,"secretId","updatedAt") VALUES
        ('ca','a','openai-codex','ChatGPT','sa',now() - interval '1 day'),
        ('ca2','a','openai-codex','Other ChatGPT','sa2',now()),
        ('cb','b','openrouter','Router','sb',now());
      INSERT INTO space_model_preferences (id,"spaceId","userId","credentialId","modelId","isDefault","updatedAt") VALUES
        ('p1','s','a','ca','gpt-6-sol',true,now() - interval '1 day'),
        ('p1b','s','a','ca2','gpt-6-luna',false,now()),
        ('p2','t','a','ca','gpt-6-sol',true,now()),
        ('p3','u','a','ca','gpt-retired',true,now()),
        ('p4','s','b','cb','gpt-6-sol',true,now());
      INSERT INTO bots (id,"spaceId","userId",name,color,"createdAt","updatedAt","modelProvider","modelId") VALUES
        ('first','s','a','First','#111111',now(),now(),'openai-codex','gpt-6.1-sol'),
        ('second','s','a','Second','#111111',now(),now(),'openai-codex','gpt-retired'),
        ('third','s','b','Third','#111111',now(),now(),'openrouter','gpt-6-sol');
    `);
    await applyMigration(db, migration);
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
      { agentHarness: "codex", harnessModel: "gpt-6-sol", modelAuto: false },
      { agentHarness: "pi-native", harnessModel: null, modelAuto: true },
      { agentHarness: "pi-native", harnessModel: null, modelAuto: false },
      { agentHarness: "pi-native", harnessModel: null, modelAuto: false },
    ]);
    expect(
      await prisma.bot.findMany({ orderBy: { id: "asc" }, select: { modelProvider: true } }),
    ).toEqual([
      { modelProvider: "codex" },
      { modelProvider: "openai-codex" },
      { modelProvider: "openrouter" },
    ]);
    expect(await prisma.spaceModelPreference.count({ where: { isDefault: true } })).toBe(4);
  } finally {
    await database.close();
  }
}, 60_000);
