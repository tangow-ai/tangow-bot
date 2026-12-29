import { describe, expect, it } from "vitest";
import { moveItems } from "./sections";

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
