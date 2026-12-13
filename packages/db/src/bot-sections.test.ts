import { SECTION_ICON_IDS } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { bootstrapUserSpace } from "./bootstrap-user.js";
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
