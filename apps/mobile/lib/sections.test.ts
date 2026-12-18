import { DIRECT_MESSAGES_SLOT } from "@tangow/core";
import { describe, expect, it } from "vitest";
import type { MobileBot, MobileGroup } from "./api";
import type { InboxSection, InboxSpaceItem } from "./inbox-spaces";
import { movedSectionOrder, moveItems, organizeMove } from "./sections";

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

describe("movedSectionOrder", () => {
  it("saves where Direct messages lands among the sections", () => {
    const slots = ["a", DIRECT_MESSAGES_SLOT, "b"];
    expect(movedSectionOrder(slots, [1], 3)).toEqual({
      sectionIds: ["a", "b"],
      directMessagesAt: 2,
    });
    expect(movedSectionOrder(slots, [2], 0)).toEqual({
      sectionIds: ["b", "a"],
      directMessagesAt: 2,
    });
  });

  it("sends only the sections when the list has no Direct messages row", () => {
    expect(movedSectionOrder(["a", "b"], [0], 2)).toEqual({ sectionIds: ["b", "a"] });
  });
});

describe("organizeMove", () => {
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
    expect(organizeMove(items, [...from], to)).toEqual(expected);
  });
});
