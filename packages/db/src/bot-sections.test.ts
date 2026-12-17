import { SECTION_ICON_IDS } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { bootstrapUserSpace } from "./bootstrap-user.js";
import { createGroupRepos } from "./groups.js";
import { openPgliteDatabase } from "./pglite.test-support.js";
import { createRepos } from "./repos.js";
import { BotSectionNameConflictError, IsolationError } from "./scope.js";

async function openFixture() {
  const database = await openPgliteDatabase();
  const { prisma } = database;
  const repos = createRepos(prisma);
  const people = {} as Record<"ann" | "ben", { actor: Parameters<typeof repos.listBots>[0] }>;
  for (const id of ["ann", "ben"] as const) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
    await bootstrapUserSpace(
      prisma,
      { id },
      { signupsEnabled: "true", signupAllowlist: undefined },
    );
    const { spaceId } = await prisma.spaceMember.findFirstOrThrow({ where: { userId: id } });
    people[id] = {
      actor: { userId: id, spaceId, email: `${id}@tangow.test`, isDeploymentOwner: false },
    };
  }
  const makeBot = (who: "ann" | "ben", name: string) =>
    repos.createBot(people[who].actor, {
      name,
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
  return { database, repos, people, makeBot };
}

describe("bot section icons", () => {
  it("gives a new section the first icon the person does not use, then the least used", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const { actor } = people.ann;
      const bot = await makeBot("ann", "Bot");
      const icons: string[] = [];
      for (let index = 0; index < SECTION_ICON_IDS.length + 1; index++) {
        const section = await repos.createBotSection(actor, { botId: bot.id, name: `S${index}` });
        icons.push(section.icon);
      }
      expect(icons.slice(0, SECTION_ICON_IDS.length)).toEqual([...SECTION_ICON_IDS]);
      expect(icons[SECTION_ICON_IDS.length]).toBe("briefcase");
      expect((await repos.listBotSections(actor)).map((section) => section.icon)).toEqual(icons);
    } finally {
      await database.close();
    }
  }, 60_000);

  it("counts only the person's own sections in the space when picking", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const annBot = await makeBot("ann", "Bot");
      const benBot = await makeBot("ben", "Bot");
      await repos.createBotSection(people.ann.actor, { botId: annBot.id, name: "Work" });
      const benSection = await repos.createBotSection(people.ben.actor, {
        botId: benBot.id,
        name: "Work",
      });
      expect(benSection.icon).toBe("briefcase");
    } finally {
      await database.close();
    }
  }, 60_000);

  it("keeps the existing section and its icon when the name is already taken", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const { actor } = people.ann;
      const first = await makeBot("ann", "First");
      const second = await makeBot("ann", "Second");
      const section = await repos.createBotSection(actor, {
        botId: first.id,
        name: "Work",
        icon: "bulb",
      });
      const again = await repos.createBotSection(actor, {
        botId: second.id,
        name: "Work",
        icon: "safe",
      });
      expect(again).toEqual(section);
      expect(again.icon).toBe("bulb");
      expect((await repos.listBots(actor)).find((bot) => bot.id === second.id)?.sectionId).toBe(
        section.id,
      );
    } finally {
      await database.close();
    }
  }, 60_000);

  it("updates the icon alone, the name alone, or both", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const { actor } = people.ann;
      const bot = await makeBot("ann", "Bot");
      const section = await repos.createBotSection(actor, { botId: bot.id, name: "Work" });

      const iconOnly = await repos.updateBotSection(actor, { sectionId: section.id, icon: "book" });
      expect(iconOnly).toMatchObject({ name: "Work", icon: "book" });

      const nameOnly = await repos.updateBotSection(actor, {
        sectionId: section.id,
        name: "Home",
      });
      expect(nameOnly).toMatchObject({ name: "Home", icon: "book" });

      const both = await repos.updateBotSection(actor, {
        sectionId: section.id,
        name: "Play",
        icon: "clay",
      });
      expect(both).toMatchObject({ name: "Play", icon: "clay" });
      expect(await repos.listBotSections(actor)).toEqual([expect.objectContaining(both)]);
    } finally {
      await database.close();
    }
  }, 60_000);

  it("still reports a name conflict when updating a name", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const { actor } = people.ann;
      const bot = await makeBot("ann", "Bot");
      await repos.createBotSection(actor, { botId: bot.id, name: "Work" });
      const other = await repos.createBotSection(actor, { botId: bot.id, name: "Home" });
      await expect(
        repos.updateBotSection(actor, { sectionId: other.id, name: "Work", icon: "book" }),
      ).rejects.toBeInstanceOf(BotSectionNameConflictError);
      expect((await repos.listBotSections(actor)).find((s) => s.id === other.id)?.icon).not.toBe(
        "book",
      );
    } finally {
      await database.close();
    }
  }, 60_000);

  it("refuses another person's or another space's section and conversation", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const annBot = await makeBot("ann", "Bot");
      const benBot = await makeBot("ben", "Bot");
      const section = await repos.createBotSection(people.ann.actor, {
        botId: annBot.id,
        name: "Work",
        icon: "house",
      });

      await expect(
        repos.updateBotSection(people.ben.actor, { sectionId: section.id, icon: "book" }),
      ).rejects.toBeInstanceOf(IsolationError);
      await expect(
        repos.updateBotSection(
          { ...people.ann.actor, spaceId: people.ben.actor.spaceId },
          { sectionId: section.id, icon: "book" },
        ),
      ).rejects.toBeInstanceOf(IsolationError);
      await expect(
        repos.createBotSection(people.ann.actor, { botId: benBot.id, name: "Mine" }),
      ).rejects.toBeInstanceOf(IsolationError);

      expect(await repos.listBotSections(people.ben.actor)).toEqual([]);
      expect(await repos.listBotSections(people.ann.actor)).toEqual([
        expect.objectContaining({ id: section.id, icon: "house" }),
      ]);
    } finally {
      await database.close();
    }
  }, 60_000);
});

describe("managing sections without a conversation", () => {
  it("creates an empty section, then reports a taken name as a conflict", async () => {
    const { database, repos, people } = await openFixture();
    try {
      const { actor } = people.ann;
      const first = await repos.createBotSection(actor, { name: "Work" });
      const second = await repos.createBotSection(actor, { name: "Home", icon: "book" });
      expect(first).toMatchObject({ name: "Work", icon: SECTION_ICON_IDS[0] });
      expect(second).toMatchObject({ name: "Home", icon: "book" });
      expect((await repos.listBotSections(actor)).map((section) => section.id)).toEqual([
        first.id,
        second.id,
      ]);
      await expect(repos.createBotSection(actor, { name: "Work" })).rejects.toBeInstanceOf(
        BotSectionNameConflictError,
      );
      expect(await repos.listBotSections(actor)).toHaveLength(2);
      // Another person may use the same name.
      await repos.createBotSection(people.ben.actor, { name: "Work" });
    } finally {
      await database.close();
    }
  }, 60_000);

  it("reorders exactly the person's own sections", async () => {
    const { database, repos, people } = await openFixture();
    try {
      const { actor } = people.ann;
      const a = await repos.createBotSection(actor, { name: "A" });
      const b = await repos.createBotSection(actor, { name: "B" });
      const c = await repos.createBotSection(actor, { name: "C" });
      const benSection = await repos.createBotSection(people.ben.actor, { name: "Ben" });

      const reordered = await repos.reorderBotSections(actor, [c.id, a.id, b.id]);
      expect(reordered.map((section) => section.id)).toEqual([c.id, a.id, b.id]);
      expect((await repos.listBotSections(actor)).map((section) => section.id)).toEqual([
        c.id,
        a.id,
        b.id,
      ]);

      for (const ids of [
        [c.id, a.id],
        [c.id, a.id, b.id, benSection.id],
        [c.id, a.id, benSection.id],
        [c.id, a.id, "missing"],
        [c.id, a.id, a.id],
      ]) {
        await expect(repos.reorderBotSections(actor, ids)).rejects.toBeInstanceOf(IsolationError);
      }
      expect((await repos.listBotSections(actor)).map((section) => section.id)).toEqual([
        c.id,
        a.id,
        b.id,
      ]);
      expect(await repos.listBotSections(people.ben.actor)).toEqual([
        expect.objectContaining({ id: benSection.id }),
      ]);
    } finally {
      await database.close();
    }
  }, 60_000);

  it("removes a section, freeing its bots and group memberships, and keeps the others", async () => {
    const { database, repos, people, makeBot } = await openFixture();
    try {
      const { actor } = people.ann;
      const bot = await makeBot("ann", "Bot");
      const group = await createGroupRepos(database.prisma).createGroup(actor, {
        name: "Crew",
        botIds: [bot.id],
      });
      const keep1 = await repos.createBotSection(actor, { name: "Keep1", icon: "bulb" });
      const doomed = await repos.createBotSection(actor, { botId: bot.id, name: "Doomed" });
      await repos.createBotSection(actor, { groupId: group.id, name: "Doomed" });
      const keep2 = await repos.createBotSection(actor, { name: "Keep2", icon: "safe" });

      await repos.removeBotSection(actor, doomed.id);

      expect(
        (await repos.listBots(actor)).find((item) => item.id === bot.id)?.sectionId,
      ).toBeNull();
      const membership = await database.prisma.chatGroupPerson.findUniqueOrThrow({
        where: { groupId_userId: { groupId: group.id, userId: actor.userId } },
      });
      expect(membership.sectionId).toBeNull();
      expect(await repos.listBotSections(actor)).toEqual([
        expect.objectContaining({ id: keep1.id, icon: "bulb" }),
        expect.objectContaining({ id: keep2.id, icon: "safe" }),
      ]);
    } finally {
      await database.close();
    }
  }, 60_000);

  it("refuses to remove another person's or another space's section", async () => {
    const { database, repos, people } = await openFixture();
    try {
      const section = await repos.createBotSection(people.ann.actor, { name: "Work" });
      await expect(repos.removeBotSection(people.ben.actor, section.id)).rejects.toBeInstanceOf(
        IsolationError,
      );
      await expect(
        repos.removeBotSection(
          { ...people.ann.actor, spaceId: people.ben.actor.spaceId },
          section.id,
        ),
      ).rejects.toBeInstanceOf(IsolationError);
      await expect(repos.removeBotSection(people.ann.actor, "missing")).rejects.toBeInstanceOf(
        IsolationError,
      );
      expect(await repos.listBotSections(people.ann.actor)).toHaveLength(1);
    } finally {
      await database.close();
    }
  }, 60_000);
});

describe("placing Direct messages among the sections", () => {
  it("keeps its place through reorders, older reorders, and removals", async () => {
    const { database, repos, people } = await openFixture();
    try {
      const { actor } = people.ann;
      const placement = async () =>
        (
          await database.prisma.spaceMember.findUniqueOrThrow({
            where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
          })
        ).directMessagesPosition;
      const a = await repos.createBotSection(actor, { name: "A" });
      const b = await repos.createBotSection(actor, { name: "B" });
      const c = await repos.createBotSection(actor, { name: "C" });

      await repos.reorderBotSections(actor, [c.id, a.id, b.id], 2);
      expect(await placement()).toBe(2);
      // An app that does not know Direct messages leaves it after the same number of sections.
      await repos.reorderBotSections(actor, [a.id, b.id, c.id]);
      expect(await placement()).toBe(2);

      const d = await repos.createBotSection(actor, { name: "D" });
      await repos.removeBotSection(actor, d.id);
      expect(await placement()).toBe(2);
      await repos.removeBotSection(actor, a.id);
      expect(await placement()).toBe(1);
      // With no section left below it, it is last: a new section then goes before it.
      await repos.removeBotSection(actor, c.id);
      expect(await placement()).toBeNull();

      await repos.reorderBotSections(actor, [b.id], 0);
      expect(await placement()).toBe(0);
      await repos.reorderBotSections(actor, [b.id], 1);
      expect(await placement()).toBeNull();
    } finally {
      await database.close();
    }
  }, 60_000);
});
