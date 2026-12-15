import { describe, expect, it } from "vitest";
import { groupBotsForSidebar, reorderBotTo } from "./bot-sections.js";

const sections = [
  { id: "work", name: "Work" },
  { id: "home", name: "Home" },
];

describe("groupBotsForSidebar", () => {
  it("keeps pinned bots in one top-level group without duplicating them", () => {
    const groups = groupBotsForSidebar(
      [
        { id: "pinned", pinned: true, sectionId: "home" },
        { id: "work", pinned: false, sectionId: "work" },
        { id: "home", pinned: false, sectionId: "home" },
        { id: "loose", pinned: false, sectionId: null },
      ],
      sections,
      () => false,
    );

    expect(groups.map((group) => [group.title, group.bots.map((bot) => bot.id)])).toEqual([
      ["Pinned", ["pinned"]],
      ["Work", ["work"]],
      ["Home", ["home"]],
      ["Unassigned", ["loose"]],
    ]);
  });

  it("drops empty sections by default and keeps them when asked", () => {
    const bots = [{ id: "work", pinned: false, sectionId: "work" }];
    expect(groupBotsForSidebar(bots, sections, () => false).map((group) => group.key)).toEqual([
      "section:work",
    ]);
    expect(
      groupBotsForSidebar(bots, sections, () => false, { keepEmpty: true }).map((group) => [
        group.key,
        group.bots.length,
      ]),
    ).toEqual([
      ["section:work", 1],
      ["section:home", 0],
    ]);
  });

  it("treats bots pointing at an unavailable section as unassigned", () => {
    const groups = groupBotsForSidebar(
      [{ id: "orphan", pinned: false, sectionId: "missing" }],
      sections,
      () => false,
    );
    expect(groups).toEqual([
      {
        key: "unassigned",
        title: "Unassigned",
        bots: [{ id: "orphan", pinned: false, sectionId: "missing" }],
      },
    ]);
  });

  it("does not add a heading before sections or pins exist", () => {
    const groups = groupBotsForSidebar(
      [{ id: "first", pinned: false, sectionId: null }],
      [],
      () => false,
    );
    expect(groups[0]?.title).toBeNull();
  });
});

describe("groupBotsForSidebar with direct chats", () => {
  const isDirect = (item: { id: string }) => item.id.startsWith("bot");

  it("gathers direct chats in a last Bots group, ignoring their pin and section", () => {
    const groups = groupBotsForSidebar(
      [
        { id: "bot-pinned", pinned: true, sectionId: "work" },
        { id: "bot-work", pinned: false, sectionId: "work" },
        { id: "channel-work", pinned: false, sectionId: "work" },
        { id: "channel-loose", pinned: false, sectionId: null },
      ],
      sections,
      isDirect,
    );

    expect(
      groups.map((group) => [group.key, group.title, group.bots.map((bot) => bot.id)]),
    ).toEqual([
      ["section:work", "Work", ["channel-work"]],
      ["unassigned", "Unassigned", ["channel-loose"]],
      ["bots", "Bots", ["bot-pinned", "bot-work"]],
    ]);
  });

  it("titles loose channels when a Bots group follows, and omits an empty Bots group", () => {
    const withBots = groupBotsForSidebar(
      [
        { id: "channel", sectionId: null },
        { id: "bot", sectionId: null },
      ],
      [],
      isDirect,
    );
    expect(withBots.map((group) => group.title)).toEqual(["Unassigned", "Bots"]);

    const channelsOnly = groupBotsForSidebar([{ id: "channel", sectionId: null }], [], isDirect);
    expect(channelsOnly.map((group) => group.title)).toEqual([null]);
  });
});

describe("reorderBotTo", () => {
  const bots = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("moves a bot to the target bot's position in either direction", () => {
    expect(reorderBotTo(bots, "a", "c").map((bot) => bot.id)).toEqual(["b", "c", "a"]);
    expect(reorderBotTo(bots, "c", "a").map((bot) => bot.id)).toEqual(["c", "a", "b"]);
  });

  it("leaves the list alone when either bot is missing or unchanged", () => {
    expect(reorderBotTo(bots, "a", "missing")).toBe(bots);
    expect(reorderBotTo(bots, "a", "a")).toBe(bots);
  });
});
