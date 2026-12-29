import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PgliteDatabase } from "./pglite.test-support.js";
import { applyMigration, migrationNames, openPgliteDatabase } from "./pglite.test-support.js";

const SHARES = "20261116120000_bot_secret_shares";

let database: PgliteDatabase;
let pglite: PGlite;

beforeAll(async () => {
  const names = await migrationNames();
  database = await openPgliteDatabase(async (created) => {
    pglite = created;
    for (const name of names.slice(0, names.indexOf(SHARES))) await applyMigration(created, name);
  });
  // Raw SQL: the client also writes columns that later migrations add.
  await pglite.exec(`
    INSERT INTO "user" ("id","name","email","updatedAt") VALUES
      ('user_a','A','user_a@tangow.test',now()), ('user_b','B','user_b@tangow.test',now());
    INSERT INTO "organization" ("id","name","slug","createdAt") VALUES ('org','O','org-shares',now());
    INSERT INTO "spaces" ("id","organizationId","name") VALUES ('space','org','S');
    INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES
      ('m_user_a','org','user_a','member',now()), ('m_user_b','org','user_b','member',now());
    INSERT INTO "space_members" ("id","spaceId","organizationId","userId","createdAt") VALUES
      ('sm_user_a','space','org','user_a',now()), ('sm_user_b','space','org','user_b',now());
  `);
  for (const id of ["k1", "k2"]) {
    await pglite.query(
      `INSERT INTO "bot_secrets" ("id","userId","spaceId","name","origin","auth","ciphertext","updatedAt")
       VALUES ($1,'user_a','space',$1,'https://api.example.test','{"type":"bearer"}',$2,now())`,
      [id, `v2:${id}`],
    );
  }
  await applyMigration(pglite, SHARES);
});
afterAll(() => database.close());

describe("bot_secret_shares migration", () => {
  it("keeps every key as it was, private", async () => {
    expect(
      await database.prisma.botSecret.findMany({
        select: { id: true, ciphertext: true, sharedWithSpace: true },
        orderBy: { id: "asc" },
      }),
    ).toEqual([
      { id: "k1", ciphertext: "v2:k1", sharedWithSpace: false },
      { id: "k2", ciphertext: "v2:k2", sharedWithSpace: false },
    ]);
    expect(await database.prisma.botSecretShare.count()).toBe(0);
  });

  it("drops a key's shares with the key", async () => {
    const { prisma } = database;
    await prisma.botSecretShare.create({
      data: { secretId: "k1", spaceId: "space", userId: "user_b" },
    });
    await prisma.botSecret.delete({ where: { id: "k1" }, select: { id: true } });
    expect(await prisma.botSecretShare.count()).toBe(0);
  });

  it("refuses a share with someone outside the space", async () => {
    await expect(
      database.prisma.botSecretShare.create({
        data: { secretId: "k2", spaceId: "space", userId: "user_c" },
      }),
    ).rejects.toThrow();
  });
});
