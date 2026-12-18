import { DIRECT_MESSAGES_SLOT } from "@tangow/core";
import { describe, expect, it } from "vitest";
import { movedSectionOrder, moveItems } from "./sections";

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
