import type { InboxSection } from "@tangow/core";
import { spaceInboxItems } from "@tangow/core";
import { describe, expect, it, vi } from "vitest";
import type { MobileBot, MobileGroup } from "./api";
import type { InboxSpaceItem } from "./inbox-spaces";
import { applyDrop, dropSlots, foldSection, moveItems, organizeDrop, rowId } from "./sections";

vi.mock("./api", () => ({
  adoptDeletedSpaceFallback: vi.fn(),
  rpc: vi.fn(),
  selectedSpaceId: vi.fn(),
  selectSpace: vi.fn(),
}));

describe("moveItems", () => {
  const ids = ["a", "b", "c", "d"];

  it("moves a row down: the destination counts rows before the row leaves", () => {
    expect(moveItems(ids, [0], 3)).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a row to the end", () => {
    expect(moveItems(ids, [0], 4)).toEqual(["b", "c", "d", "a"]);
  });

  it("moves a row up", () => {
    expect(moveItems(ids, [3], 1)).toEqual(["a", "d", "b", "c"]);
  });

  it("keeps every id exactly once, so the whole list can be sent to reorder", () => {
    expect(moveItems(ids, [1, 2], 4).sort()).toEqual(ids);
  });
});

describe("organizeDrop for a chat", () => {
  const heading = (key: string, zone: InboxSection["zone"], id?: string): InboxSpaceItem => ({
    type: "heading",
    key,
    title: key,
    section: { zone, id, spaceId: "s" },
  });
  const bot = (id: string): InboxSpaceItem => ({ type: "bot", bot: { id } as MobileBot });
  const group = (id: string): InboxSpaceItem => ({ type: "group", group: { id } as MobileGroup });
  // 0 Projects, 1 writer, 2 news, 3 Ops, 4 support, 5 Direct messages, 6 planner
  const items = [
    heading("projects", "named", "p"),
    bot("writer"),
    group("news"),
    heading("ops", "named", "o"),
    bot("support"),
    heading("direct", "bots"),
    bot("planner"),
  ];

  it.each([
    [
      "a bot dropped under another section moves there",
      [6],
      4,
      { kind: "bot", id: "planner", sectionId: "o" },
    ],
    [
      "a channel dropped under another section moves there",
      [2],
      5,
      { kind: "group", id: "news", sectionId: "o" },
    ],
    [
      "a bot dropped under Direct messages leaves its section",
      [1],
      7,
      { kind: "bot", id: "writer", sectionId: null },
    ],
    ["a move under the same heading changes nothing", [4], 5, null],
    ["a drop above the first heading is refused", [4], 0, null],
    ["a channel is refused under Direct messages", [2], 7, null],
  ] as const)("%s", (_, from, to, expected) => {
    expect(organizeDrop(items, [...from], to)).toEqual(expected && { type: "chat", ...expected });
  });
});

describe("organizeDrop", () => {
  const heading = (key: string, zone: InboxSection["zone"], id?: string): InboxSpaceItem => ({
    type: "heading",
    key,
    title: key,
    section: { zone, id, spaceId: "s" },
  });
  const bot = (id: string): InboxSpaceItem => ({ type: "bot", bot: { id } as MobileBot });
  // 0 Projects, 1 writer, 2 Ops, 3 Travel (empty), 4 Other, 5 news, 6 Direct messages, 7 planner
  const items = [
    heading("projects", "named", "p"),
    bot("writer"),
    heading("ops", "named", "o"),
    heading("travel", "named", "t"),
    heading("other", "unassigned"),
    { type: "group", group: { id: "news" } as MobileGroup } as InboxSpaceItem,
    heading("direct", "bots"),
    bot("planner"),
  ];

  it.each([
    [
      "a heading moves its section after the last heading above the drop",
      [0],
      3,
      { type: "sections", sectionIds: ["o", "p", "t"], directMessagesAt: 3 },
    ],
    [
      "a heading dropped among another section's chats lands after that section",
      [3],
      1,
      { type: "sections", sectionIds: ["p", "t", "o"], directMessagesAt: 3 },
    ],
    [
      "a section dropped under Direct messages' chats stays before Other",
      [0],
      8,
      { type: "sections", sectionIds: ["o", "t", "p"], directMessagesAt: 3 },
    ],
    [
      "Direct messages moves between two sections",
      [6],
      3,
      { type: "sections", sectionIds: ["p", "o", "t"], directMessagesAt: 2 },
    ],
    ["a heading dropped where it was changes nothing", [2], 3, null],
    [
      "a chat lands in an empty section",
      [7],
      4,
      { type: "chat", kind: "bot", id: "planner", sectionId: "t" },
    ],
  ] as const)("%s", (_, from, to, expected) => {
    expect(organizeDrop(items, [...from], to)).toEqual(expected);
  });

  it("leaves Direct messages' place alone when it has no heading", () => {
    const withoutDirect = items.slice(0, 6);
    expect(organizeDrop(withoutDirect, [0], 3)).toEqual({
      type: "sections",
      sectionIds: ["o", "p", "t"],
    });
  });

  it("a held heading folds only its own chats and still moves as a section", () => {
    const { items: folded, carried } = foldSection(items, "projects");
    expect(carried).toBe(1);
    expect(folded).toEqual(items.filter((_, index) => index !== 1));
    // 0 Projects (holding writer), 1 Ops, 2 Travel: dropped after Ops.
    expect(organizeDrop(folded, [0], 2)).toEqual({
      type: "sections",
      sectionIds: ["o", "p", "t"],
      directMessagesAt: 3,
    });
    expect(foldSection(items, null)).toEqual({ items, carried: 0 });
  });
});

describe("dropSlots", () => {
  const space = {
    sections: [
      { id: "p", name: "Projects" },
      { id: "o", name: "Ops" },
      { id: "t", name: "Travel" },
    ],
    directMessages: { position: null, hidden: false } as {
      position: number | null;
      hidden: boolean;
    } | null,
    bots: [
      { id: "writer", name: "Writer", sectionId: "p" },
      { id: "scout", name: "Scout", sectionId: "o" },
      { id: "planner", name: "Planner", sectionId: null },
    ],
    groups: [
      { id: "ads", name: "ads", sectionId: "o" },
      { id: "news", name: "news", sectionId: null },
    ],
  };
  const layout = (state: typeof space): InboxSpaceItem[] =>
    spaceInboxItems({
      id: "s",
      bots: state.bots,
      groups: state.groups,
      botSections: state.sections,
      directMessages: state.directMessages ?? undefined,
    } as never);
  // Projects, writer, Ops, ads, scout, Travel, Other, news, Direct messages, planner
  const items = layout(space);
  const slots = (list: readonly InboxSpaceItem[], id: string) =>
    dropSlots(
      list,
      list.findIndex((item) => rowId(item) === id),
      (drop) => layout(applyDrop(space, drop)),
    );

  it("a held section opens its gap only between sections, where it lands", () => {
    // Folded: Projects, Ops, ads, scout, Travel, Other, …; without it: before Travel or before Other.
    expect(slots(foldSection(items, "s:section:p").items, "s:section:p")).toEqual([0, 3, 4]);
  });

  it("a channel opens one gap per section that takes it, at its sorted place", () => {
    // Without ads: under Projects' writer, its own place, under Travel, before Other's news; never
    // in Direct messages, which holds bots only.
    expect(slots(items, "ads")).toEqual([1, 3, 5, 6]);
  });
});
