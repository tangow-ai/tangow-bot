import type { SpaceBot } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import type { InboxBlock, InboxSpace, InboxSpaceItem } from "./inbox-spaces.js";
import {
  applyCollapsedSections,
  canDeleteInboxSpace,
  inboxBlocks,
  spaceHasUnread,
  spaceInboxItems,
  unreadConversationCount,
} from "./inbox-spaces.js";

function space(overrides: Partial<InboxSpace> = {}): InboxSpace {
  return {
    id: "space-work",
    name: "Work",
    isDefault: false,
    hasContent: false,
    canDelete: true,
    bots: [],
    groups: [],
    botSections: [],
    ...overrides,
  };
}

const bot: SpaceBot = {
  id: "bot-1",
  spaceId: "space-work",
  name: "Helper",
  preview: "",
  title: "",
  color: "gray",
  shapeSeed: null,
  avatarCharacter: null,
  notifyOnFinish: true,
  status: "idle",
  sectionId: null,
  unread: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const group = {
  id: "group-1",
  spaceId: "space-work",
  name: "Planning",
  preview: "",
  pinned: false,
  muted: false,
  sectionId: null,
  unread: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  members: [],
  people: [],
};

const researchSection = {
  id: "section-1",
  name: "Research",
  icon: "briefcase",
  position: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function rowIds(items: InboxSpaceItem[]) {
  return items.map((item) =>
    item.type === "bot" ? item.bot.id : item.type === "group" ? item.group.id : item.title,
  );
}

describe("applyCollapsedSections", () => {
  const items = () =>
    spaceInboxItems(
      space({
        botSections: [researchSection],
        groups: [
          { ...group, sectionId: "section-1", unread: true },
          { ...group, id: "group-2" },
        ],
      }),
    );

  it("hides a collapsed section's rows and shows the unread they hide", () => {
    const result = applyCollapsedSections(items(), new Set(["space-work:section:section-1"]));
    expect(rowIds(result)).toEqual(["Research", "Unassigned", "group-2"]);
    expect(result[0]).toMatchObject({ section: { collapsed: true, hiddenUnread: true } });
    expect(result[1]).toMatchObject({ section: { collapsed: false, hiddenUnread: false } });
  });

  it("changes nothing when nothing is collapsed", () => {
    expect(applyCollapsedSections(items(), new Set()).length).toBe(items().length);
  });

  it("still shows loose channels folded under a header that is gone", () => {
    // Only loose channels: no header names them, whatever was folded before.
    const loose = spaceInboxItems(space({ groups: [{ ...group, id: "group-2" }] }));
    expect(rowIds(applyCollapsedSections(loose, new Set(["space-work:unassigned"])))).toEqual([
      "group-2",
    ]);
  });
});

describe("spaceInboxItems", () => {
  it("lists chats by section, a bot moved to one included, then other bots under Direct messages", () => {
    const work = space({
      botSections: [researchSection],
      bots: [
        { ...bot, sectionId: "section-1" },
        { ...bot, id: "bot-2" },
      ],
      groups: [
        { ...group, sectionId: "section-1" },
        { ...group, id: "group-pinned", pinned: true },
        { ...group, id: "group-loose" },
      ],
    });
    const items = spaceInboxItems(work);
    expect(rowIds(items)).toEqual([
      "Pinned",
      "group-pinned",
      "Research",
      "group-1",
      "bot-1",
      "Unassigned",
      "group-loose",
      "Direct messages",
      "bot-2",
    ]);
    expect(items.flatMap((item) => (item.type === "heading" ? [item.section.zone] : []))).toEqual([
      "pinned",
      "named",
      "unassigned",
      "bots",
    ]);
  });

  it("never files a bot under Pinned, even when an older server still marks it pinned", () => {
    const olderServerBot = { ...bot, pinned: true } as SpaceBot;
    expect(rowIds(spaceInboxItems(space({ bots: [olderServerBot] })))).toEqual([
      "Direct messages",
      "bot-1",
    ]);
  });

  it("shows loose channels without a heading while nothing else is grouped", () => {
    expect(rowIds(spaceInboxItems(space({ groups: [group] })))).toEqual(["group-1"]);
  });

  it("shows nothing for an empty space", () => {
    expect(spaceInboxItems(space())).toEqual([]);
  });

  it("leaves the primary bot out of the list", () => {
    const chief = { ...bot, id: "chief", name: "Chief" };
    expect(rowIds(spaceInboxItems(space({ bots: [bot, chief] }), "chief"))).toEqual([
      "Direct messages",
      "bot-1",
    ]);
  });

  it("keeps an empty named section as a header of its own", () => {
    const items = spaceInboxItems(space({ botSections: [researchSection], groups: [group] }));
    expect(rowIds(items)).toEqual(["Research", "Unassigned", "group-1"]);
    expect(items[0]).toMatchObject({
      section: { zone: "named", id: "section-1", icon: "briefcase", spaceId: "space-work" },
    });
  });
});

describe("spaceInboxItems with Direct messages placed or hidden", () => {
  const offers = (items: InboxSpaceItem[]) =>
    items.flatMap((item) =>
      item.type === "heading" ? [[item.title, item.section.directMessages ?? null]] : [],
    );
  const filed = space({
    botSections: [researchSection],
    bots: [
      { ...bot, sectionId: "section-1" },
      { ...bot, id: "bot-2" },
    ],
  });

  it("puts Direct messages at its place among the sections and offers to hide it", () => {
    const items = spaceInboxItems({ ...filed, directMessages: { position: 0, hidden: false } });
    expect(rowIds(items)).toEqual(["Direct messages", "bot-2", "Research", "bot-1"]);
    expect(offers(items)).toEqual([
      ["Direct messages", "hide"],
      ["Research", null],
    ]);
  });

  it("leaves hidden Direct messages out and offers to show it from a section", () => {
    const items = spaceInboxItems({ ...filed, directMessages: { position: 0, hidden: true } });
    expect(rowIds(items)).toEqual(["Research", "bot-1"]);
    expect(offers(items)).toEqual([["Research", "show"]]);
  });

  it("keeps Direct messages, with nothing to offer, without a section or on an older server", () => {
    const loose = space({ bots: [bot] });
    expect(
      offers(spaceInboxItems({ ...loose, directMessages: { position: null, hidden: true } })),
    ).toEqual([["Direct messages", null]]);
    expect(offers(spaceInboxItems(filed))).toEqual([
      ["Research", null],
      ["Direct messages", null],
    ]);
  });
});

describe("inboxBlocks", () => {
  const ids = (blocks: InboxBlock[]) =>
    blocks.map((block) => [block.heading?.title ?? null, ...rowIds(block.rows)]);

  it("puts each section's rows under its header, a folded or empty section keeping its header alone", () => {
    const items = spaceInboxItems(
      space({
        botSections: [
          researchSection,
          { ...researchSection, id: "section-2", name: "Empty", position: 1 },
        ],
        bots: [bot],
        groups: [
          { ...group, sectionId: "section-1" },
          { ...group, id: "group-loose" },
        ],
      }),
    );
    const folded = applyCollapsedSections(items, new Set(["space-work:section:section-1"]));
    expect(ids(inboxBlocks(folded))).toEqual([
      ["Research"],
      ["Empty"],
      ["Unassigned", "group-loose"],
      ["Direct messages", "bot-1"],
    ]);
  });

  it("gives rows without a header a card of their own", () => {
    const loose = space({ groups: [group, { ...group, id: "group-2" }] });
    expect(ids(inboxBlocks(spaceInboxItems(loose)))).toEqual([[null, "group-1", "group-2"]]);
  });
});

describe("spaceHasUnread", () => {
  it("counts an unread bot or group, but not the primary bot", () => {
    expect(spaceHasUnread(space({ groups: [{ ...group, unread: true }] }))).toBe(true);
    expect(spaceHasUnread(space({ bots: [{ ...bot, unread: true }] }), "bot-1")).toBe(false);
    expect(spaceHasUnread(space({ bots: [{ ...bot, unread: true }] }), "chief")).toBe(true);
    expect(spaceHasUnread(space({ bots: [bot], groups: [group] }))).toBe(false);
  });
});

describe("canDeleteInboxSpace", () => {
  it("keeps the default space", () => {
    expect(canDeleteInboxSpace(space({ isDefault: true }))).toBe(false);
  });

  it.each([undefined, false])("hides deletion unless ownership is explicit (%s)", (canDelete) => {
    expect(canDeleteInboxSpace(space({ canDelete }))).toBe(false);
  });

  it("offers deletion for an explicitly authorized empty non-default space", () => {
    expect(canDeleteInboxSpace(space())).toBe(true);
  });

  it("hides deletion while a space still has content", () => {
    expect(canDeleteInboxSpace(space({ hasContent: true }))).toBe(false);
  });
});

describe("unreadConversationCount", () => {
  it("adds up unread agents and groups across every space", () => {
    expect(
      unreadConversationCount([
        { bots: [{ unread: true }, { unread: false }], groups: [{ unread: true }] },
        { bots: [], groups: [{ unread: false }] },
        { bots: [{ unread: true }], groups: [] },
      ]),
    ).toBe(3);
    expect(unreadConversationCount([])).toBe(0);
  });
});
