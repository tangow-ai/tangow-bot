import type { Actor } from "@tangow/contracts";
import { nextCronDate } from "@tangow/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapUserSpace } from "./bootstrap-user.js";
import { setBotSharing } from "./bot-sharing.js";
import type { PrismaClient } from "./client.js";
import { createGroupRepos } from "./groups.js";
import type { PgliteDatabase } from "./pglite.test-support.js";
import { openPgliteDatabase } from "./pglite.test-support.js";
import {
  PRIMARY_BOT_SPAWN_KEY,
  PrimaryBotError,
  setPrimaryBot,
  syncWakeRoutines,
} from "./primary-bot.js";
import { createRepos } from "./repos.js";

const SIGNUPS = { signupsEnabled: "true", signupAllowlist: undefined };

let database: PgliteDatabase;
let prisma: PrismaClient;
let repos: ReturnType<typeof createRepos>;
let people = 0;

beforeAll(async () => {
  database = await openPgliteDatabase();
  prisma = database.prisma;
  repos = createRepos(prisma);
}, 60_000);

afterAll(() => database.close());

/** A new person with their personal space, as signing up leaves them. */
async function person(): Promise<Actor> {
  const id = `person-${++people}`;
  const email = `${id}@tangow.test`;
  await prisma.user.create({ data: { id, name: id, email } });
  const { spaceId } = await bootstrapUserSpace(prisma, { id }, SIGNUPS);
  return { userId: id, spaceId, email, isDeploymentOwner: false };
}

/** Puts `actor` in someone else's space, as an accepted invitation does. */
async function joinSpaceOf(actor: Actor, owner: Actor): Promise<Actor> {
  const now = new Date();
  await prisma.member.create({
    data: {
      id: `${actor.userId}-in-${owner.spaceId}`,
      organizationId: owner.spaceId,
      userId: actor.userId,
      role: "member",
      createdAt: now,
    },
  });
  await prisma.spaceMember.create({
    data: {
      id: `${actor.userId}-sm-${owner.spaceId}`,
      spaceId: owner.spaceId,
      organizationId: owner.spaceId,
      userId: actor.userId,
      role: "member",
      createdAt: now,
    },
  });
  return { ...actor, spaceId: owner.spaceId };
}

function createBot(
  actor: Actor,
  name: string,
  extra: { spawnKey?: string; parentBotId?: string } = {},
) {
  return repos.createBot(actor, {
    name,
    title: "",
    description: "",
    instructions: "",
    notifyOnFinish: true,
    ...extra,
  });
}

async function pointer(actor: Actor) {
  return (await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } })).primaryBotId;
}

describe("the primary bot pointer", () => {
  it("goes to the first top-level bot a person creates in their personal space, and stays", async () => {
    const ana = await person();
    const first = await createBot(ana, "First");
    await createBot(ana, "Child", { parentBotId: first.id });
    await createBot(ana, "Second");

    expect(await pointer(ana)).toBe(first.id);
  }, 30_000);

  it("is not given to a bot created in another space", async () => {
    const ana = await person();
    const bob = await person();
    const inBobsSpace = await joinSpaceOf(ana, bob);
    await createBot(inBobsSpace, "Team bot");

    expect(await pointer(ana)).toBeNull();
  }, 30_000);
});

describe("ensurePrimaryBot", () => {
  it("skips a shared onboarding bot and makes a private Chief", async () => {
    const owner = await person();
    const shared = await createBot(owner, "Scout", { spawnKey: PRIMARY_BOT_SPAWN_KEY });
    await prisma.user.update({ where: { id: owner.userId }, data: { primaryBotId: null } });
    await setBotSharing(prisma, owner, { botId: shared.id, visibility: "space", userIds: [] });
    const chief = await repos.ensurePrimaryBot(owner);
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: chief! } })).toMatchObject({
      name: "Chief",
      visibility: "private",
    });
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: shared.id } })).toMatchObject({
      visibility: "space",
    });
  });

  it("adopts a private bot even when a shared bot comes first", async () => {
    const owner = await person();
    const shared = await createBot(owner, "Scout");
    const kept = await createBot(owner, "Writer");
    await prisma.user.update({ where: { id: owner.userId }, data: { primaryBotId: null } });
    await setBotSharing(prisma, owner, { botId: shared.id, visibility: "space", userIds: [] });

    expect(await repos.ensurePrimaryBot(owner)).toBe(kept.id);
  });

  it("adopts the onboarding bot over earlier bots", async () => {
    const ana = await person();
    await createBot(ana, "Earlier");
    const chief = await createBot(ana, "Chief", { spawnKey: PRIMARY_BOT_SPAWN_KEY });
    await prisma.user.update({ where: { id: ana.userId }, data: { primaryBotId: null } });

    expect(await repos.ensurePrimaryBot(ana)).toBe(chief.id);
  }, 30_000);

  it("adopts the first eligible bot, skipping archived ones", async () => {
    const ana = await person();
    const archived = await createBot(ana, "Archived");
    const kept = await createBot(ana, "Kept");
    await prisma.bot.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    await prisma.user.update({ where: { id: ana.userId }, data: { primaryBotId: null } });

    expect(await repos.ensurePrimaryBot(ana)).toBe(kept.id);
  }, 30_000);

  it("creates Chief in the personal space for someone with no bot there, once", async () => {
    const ana = await person();
    const bob = await person();
    const inBobsSpace = await joinSpaceOf(ana, bob);

    const [first, second] = await Promise.all([
      repos.ensurePrimaryBot(inBobsSpace),
      repos.ensurePrimaryBot(inBobsSpace),
    ]);
    const again = await repos.ensurePrimaryBot(inBobsSpace);

    const bots = await prisma.bot.findMany({ where: { userId: ana.userId } });
    expect(bots).toHaveLength(1);
    expect(bots[0]).toMatchObject({
      id: first,
      name: "Chief",
      spaceId: ana.spaceId,
      spawnKey: PRIMARY_BOT_SPAWN_KEY,
    });
    expect([second, again]).toEqual([first, first]);
  }, 30_000);
});

describe("choosing and keeping the primary bot", () => {
  it("refuses sharing a primary bot but lets its owner undo an existing share", async () => {
    const owner = await person();
    const { id: botId } = await createBot(owner, "Chief");
    await expect(
      setBotSharing(prisma, owner, { botId, visibility: "space", userIds: [] }),
    ).rejects.toThrow(PrimaryBotError);
    await prisma.bot.update({ where: { id: botId }, data: { visibility: "space" } });
    await repos.ensurePrimaryBot(owner);
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).toMatchObject({
      visibility: "space",
    });
    await setBotSharing(prisma, owner, { botId, visibility: "private", userIds: [] });
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).toMatchObject({
      visibility: "private",
    });
  });

  it("moves the pointer to another eligible bot only", async () => {
    const ana = await person();
    const bob = await person();
    const first = await createBot(ana, "First");
    const second = await createBot(ana, "Second");
    const child = await createBot(ana, "Child", { parentBotId: first.id });
    const bobs = await createBot(await joinSpaceOf(bob, ana), "Bob's");
    await setBotSharing(
      prisma,
      { ...bob, spaceId: ana.spaceId },
      { botId: bobs.id, visibility: "space", userIds: [] },
    );

    await setPrimaryBot(prisma, ana.userId, second.id);
    expect(await pointer(ana)).toBe(second.id);
    await expect(setPrimaryBot(prisma, ana.userId, child.id)).rejects.toThrow(PrimaryBotError);
    await expect(setPrimaryBot(prisma, ana.userId, bobs.id, true)).rejects.toThrow(PrimaryBotError);
    expect(await pointer(ana)).toBe(second.id);
  }, 30_000);
});

describe("a primary bot in groups", () => {
  const groups = () => createGroupRepos(prisma);
  /** Ana, her primary bot and a second bot, with Bob in her space. */
  async function setup() {
    const ana = await person();
    const bob = await person();
    const bobInAna = await joinSpaceOf(bob, ana);
    const primary = await createBot(ana, "Primary");
    const other = await createBot(ana, "Other");
    return { ana, bobInAna, bob, primary, other };
  }
  const create = (actor: Actor, botIds: string[], userIds: string[] = []) =>
    groups().createGroup(actor, { name: "Crew", botIds, userIds });

  it("may sit in a group whose only human is its owner", async () => {
    const { ana, bobInAna, primary, other } = await setup();

    const group = await create(ana, [primary.id, other.id]);
    await groups().updateGroup(ana, { groupId: group.id, botIds: [primary.id] });
    await expect(
      groups().updateGroup(ana, { groupId: group.id, userIds: [bobInAna.userId] }),
    ).rejects.toThrow(PrimaryBotError);
  }, 30_000);

  it("is refused in a new group with another person", async () => {
    const { ana, bobInAna, primary, other } = await setup();

    await expect(create(ana, [primary.id, other.id], [bobInAna.userId])).rejects.toThrow(
      "A primary bot only talks to its owner.",
    );
  }, 30_000);

  it("is refused when added to a group that has another person", async () => {
    const { ana, bobInAna, primary, other } = await setup();
    const group = await create(ana, [other.id], [bobInAna.userId]);

    await expect(
      groups().updateGroup(ana, { groupId: group.id, botIds: [other.id, primary.id] }),
    ).rejects.toThrow(PrimaryBotError);
  }, 30_000);

  it("is refused when another person's primary bot is shared into a group", async () => {
    const { ana, bobInAna, bob, primary } = await setup();
    await prisma.bot.update({ where: { id: primary.id }, data: { visibility: "space" } });
    const bobsOwn = await createBot(bobInAna, "Bob's own");

    await expect(create(bobInAna, [primary.id, bobsOwn.id])).rejects.toThrow(PrimaryBotError);
    expect(await pointer(ana)).toBe(primary.id);
    expect(await pointer(bob)).not.toBe(primary.id);
  }, 30_000);

  it("cannot become primary while in a group with another person", async () => {
    const { ana, bobInAna, primary, other } = await setup();
    await create(ana, [other.id], [bobInAna.userId]);

    await expect(setPrimaryBot(prisma, ana.userId, other.id)).rejects.toThrow(PrimaryBotError);
    expect(await pointer(ana)).toBe(primary.id);
  }, 30_000);

  it("is not adopted by ensurePrimaryBot while in a group with another person", async () => {
    const { ana, bobInAna, primary, other } = await setup();
    await prisma.user.update({ where: { id: ana.userId }, data: { primaryBotId: null } });
    await create(ana, [primary.id], [bobInAna.userId]);

    expect(await repos.ensurePrimaryBot(ana)).toBe(other.id);
  }, 30_000);

  it("can become primary while only in groups of its owner alone", async () => {
    const { ana, other } = await setup();
    await create(ana, [other.id]);

    await setPrimaryBot(prisma, ana.userId, other.id);
    expect(await pointer(ana)).toBe(other.id);
  }, 30_000);
});

describe("the primary bot's wakes", () => {
  const wakes = (actor: Actor) =>
    prisma.routine.findMany({
      where: { userId: actor.userId, internal: { not: null } },
      orderBy: { internal: "asc" },
      select: { internal: true, botId: true, threadId: true, timezone: true, nextRunAt: true },
    });

  it("start with the first time zone, follow the pointer and each new time zone", async () => {
    const ana = await person();
    const first = await createBot(ana, "First");
    expect(await wakes(ana)).toEqual([]);

    await prisma.user.update({ where: { id: ana.userId }, data: { timezone: "Europe/Paris" } });
    await Promise.all([syncWakeRoutines(prisma, ana.userId), syncWakeRoutines(prisma, ana.userId)]);
    const firstThread = (await prisma.thread.findUniqueOrThrow({ where: { botId: first.id } })).id;
    expect(await wakes(ana)).toEqual(
      ["evening", "midday", "morning"].map((internal) =>
        expect.objectContaining({
          internal,
          botId: first.id,
          threadId: firstThread,
          timezone: "Europe/Paris",
        }),
      ),
    );
    const followup = await prisma.routine.create({
      data: {
        spaceId: ana.spaceId,
        botId: first.id,
        userId: ana.userId,
        threadId: firstThread,
        name: "followup",
        prompt: "Check the reply.",
        crons: [],
        internal: "followup",
      },
    });

    const second = await createBot(ana, "Second");
    await setPrimaryBot(prisma, ana.userId, second.id);
    const secondThread = (await prisma.thread.findUniqueOrThrow({ where: { botId: second.id } }))
      .id;
    expect(await wakes(ana)).toHaveLength(4);
    for (const wake of await wakes(ana)) {
      expect(wake).toMatchObject({ botId: second.id, threadId: secondThread });
    }
    expect(await prisma.routine.findUniqueOrThrow({ where: { id: followup.id } })).toMatchObject({
      botId: second.id,
    });

    const [morning] = (await wakes(ana)).filter((wake) => wake.internal === "morning");
    await prisma.user.update({ where: { id: ana.userId }, data: { timezone: "Asia/Tokyo" } });
    await syncWakeRoutines(prisma, ana.userId);
    const [moved] = (await wakes(ana)).filter((wake) => wake.internal === "morning");
    expect(moved?.timezone).toBe("Asia/Tokyo");
    expect(moved?.nextRunAt).toEqual(nextCronDate("0 8 * * *", new Date(), "Asia/Tokyo"));
    expect(moved?.nextRunAt).not.toEqual(morning?.nextRunAt);
  }, 30_000);
  it("come to a primary bot chosen before wakes existed, on the next ensurePrimaryBot", async () => {
    const ana = await person();
    await createBot(ana, "Early");
    await prisma.user.update({ where: { id: ana.userId }, data: { timezone: "Europe/Paris" } });
    expect(await wakes(ana)).toEqual([]);

    await repos.ensurePrimaryBot(ana);
    expect((await wakes(ana)).map((wake) => wake.internal)).toEqual([
      "evening",
      "midday",
      "morning",
    ]);
  });
});
