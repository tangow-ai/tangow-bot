import { describe, expect, it } from "vitest";
import {
  DIRECT_MESSAGES_SLOT,
  dropTarget,
  groupBotsForSidebar,
  groupLibraryShelves,
  moveSection,
  reorderBotTo,
  sectionSlots,
} from "./bot-sections.js";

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

  it("keeps a direct chat in the section it was moved to, else in a last Direct messages group", () => {
    const groups = groupBotsForSidebar(
      [
        { id: "bot-pinned", pinned: true, sectionId: null },
        { id: "bot-work", pinned: false, sectionId: "work" },
        { id: "bot-orphan", pinned: false, sectionId: "missing" },
        { id: "channel-work", pinned: false, sectionId: "work" },
        { id: "channel-loose", pinned: false, sectionId: null },
      ],
      sections,
      isDirect,
    );

    expect(
      groups.map((group) => [group.key, group.title, group.bots.map((bot) => bot.id)]),
    ).toEqual([
      ["section:work", "Work", ["channel-work", "bot-work"]],
      ["unassigned", "Unassigned", ["channel-loose"]],
      ["bots", "Direct messages", ["bot-pinned", "bot-orphan"]],
    ]);
  });

  it("lists a section's channels before its bots, each in the order given", () => {
    const [work] = groupBotsForSidebar(
      [
        { id: "bot-recent", sectionId: "work" },
        { id: "channel-a", sectionId: "work" },
        { id: "bot-older", sectionId: "work" },
        { id: "channel-b", sectionId: "work" },
      ],
      sections,
      isDirect,
    );
    expect(work?.bots.map((item) => item.id)).toEqual([
      "channel-a",
      "channel-b",
      "bot-recent",
      "bot-older",
    ]);
  });

  it("titles loose channels when Direct messages follows, and omits an empty Direct messages", () => {
    const withBots = groupBotsForSidebar(
      [
        { id: "channel", sectionId: null },
        { id: "bot", sectionId: null },
      ],
      [],
      isDirect,
    );
    expect(withBots.map((group) => group.title)).toEqual(["Unassigned", "Direct messages"]);

    const channelsOnly = groupBotsForSidebar([{ id: "channel", sectionId: null }], [], isDirect);
    expect(channelsOnly.map((group) => group.title)).toEqual([null]);
  });

  const chats = [
    { id: "bot-loose", sectionId: null },
    { id: "channel-work", sectionId: "work" },
    { id: "channel-home", sectionId: "home" },
    { id: "channel-loose", sectionId: null },
  ];
  const keysWith = (directMessages: { position: number | null; hidden: boolean }) =>
    groupBotsForSidebar(chats, sections, isDirect, { directMessages }).map((group) => group.key);

  it("puts Direct messages after the stored number of sections, last when there is none", () => {
    expect(keysWith({ position: 0, hidden: false })).toEqual([
      "bots",
      "section:work",
      "section:home",
      "unassigned",
    ]);
    expect(keysWith({ position: 1, hidden: false })).toEqual([
      "section:work",
      "bots",
      "section:home",
      "unassigned",
    ]);
    // A section removed since leaves a position past the end: Direct messages goes last.
    for (const position of [null, 2, 5]) {
      expect(keysWith({ position, hidden: false })).toEqual([
        "section:work",
        "section:home",
        "unassigned",
        "bots",
      ]);
    }
  });

  it("hides Direct messages only while a drawn section can show it again", () => {
    expect(keysWith({ position: 1, hidden: true })).not.toContain("bots");
    const loneBot = [{ id: "bot-loose", sectionId: null }];
    const hidden = { position: null, hidden: true };
    for (const someSections of [[], sections]) {
      expect(
        groupBotsForSidebar(loneBot, someSections, isDirect, { directMessages: hidden }).map(
          (group) => group.key,
        ),
      ).toEqual(["bots"]);
    }
    expect(
      groupBotsForSidebar(loneBot, sections, isDirect, {
        directMessages: hidden,
        keepEmpty: true,
      }).map((group) => group.key),
    ).toEqual(["section:work", "section:home"]);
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

describe("moveSection", () => {
  const three = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("places Direct messages among the sections, last when it has no place", () => {
    expect(sectionSlots(three, { position: 1 })).toEqual(["a", DIRECT_MESSAGES_SLOT, "b", "c"]);
    expect(sectionSlots(three, { position: null })).toEqual(["a", "b", "c", DIRECT_MESSAGES_SLOT]);
    expect(sectionSlots(three, { position: 9 })).toEqual(["a", "b", "c", DIRECT_MESSAGES_SLOT]);
  });

  it("reorders the sections around Direct messages and says where it lands", () => {
    const slots = sectionSlots(three, { position: 1 });
    expect(moveSection(slots, "c", "a")).toEqual({
      sectionIds: ["c", "a", "b"],
      directMessagesAt: 2,
    });
    expect(moveSection(slots, DIRECT_MESSAGES_SLOT, "c")).toEqual({
      sectionIds: ["a", "b", "c"],
      directMessagesAt: 3,
    });
    expect(moveSection(slots, "a", "a")).toBeNull();
  });
});

describe("groupLibraryShelves", () => {
  it("shelves a channel's object by the channel's section, and what bots handed over directly under Bots", () => {
    const shelves = groupLibraryShelves(
      [
        { id: "trip-plan", botId: "boba", groupId: "trip" },
        { id: "brief", botId: "chief", groupId: null },
        { id: "shared-bot-file", botId: "shared", groupId: null },
        { id: "loose-channel-file", botId: "boba", groupId: "loose" },
        { id: "report", botId: "warren", groupId: null },
      ],
      {
        groups: [
          { id: "trip", sectionId: "home" },
          { id: "loose", sectionId: null },
        ],
        botSections: sections,
      },
    );

    expect(shelves.map((shelf) => [shelf.key, shelf.bots.map((object) => object.id)])).toEqual([
      ["section:home", ["trip-plan"]],
      ["unassigned", ["loose-channel-file"]],
      ["bots", ["brief", "shared-bot-file", "report"]],
    ]);
  });

  it("titles the unassigned shelf only when it is not alone", () => {
    const space = { groups: [{ id: "loose", sectionId: null }], botSections: [] };
    const alone = groupLibraryShelves([{ id: "f", botId: "boba", groupId: "loose" }], space);
    expect(alone.map((shelf) => [shelf.key, shelf.titled])).toEqual([["unassigned", false]]);
    const withBots = groupLibraryShelves(
      [
        { id: "f", botId: "boba", groupId: "loose" },
        { id: "g", botId: "chief", groupId: null },
      ],
      space,
    );
    expect(withBots.map((shelf) => [shelf.key, shelf.titled])).toEqual([
      ["unassigned", true],
      ["bots", true],
    ]);
  });
});

describe("dropTarget", () => {
  it.each([
    ["bot", { kind: "section", sectionId: "work" }, { sectionId: "work" }],
    ["bot", { kind: "direct" }, { sectionId: null }],
    ["bot", { kind: "unassigned" }, null],
    ["bot", { kind: "pinned" }, null],
    ["group", { kind: "section", sectionId: "work" }, { sectionId: "work" }],
    ["group", { kind: "direct" }, null],
    ["group", { kind: "unassigned" }, { sectionId: null }],
    ["group", { kind: "pinned" }, null],
  ] as const)("%s dropped on %j gives %j", (item, target, expected) => {
    expect(dropTarget(item, target)).toEqual(expected);
  });
});
