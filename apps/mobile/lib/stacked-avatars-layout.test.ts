import { describe, expect, it } from "vitest";
import { stackedAvatarsLayout } from "./stacked-avatars-layout";

describe("stackedAvatarsLayout", () => {
  it("shows every item when there are fewer than max", () => {
    const { shown, overflow } = stackedAvatarsLayout(["a", "b"], 3);
    expect(shown).toEqual(["a", "b"]);
    expect(overflow).toBe(0);
  });

  it("caps the shown items at max and counts the rest as overflow", () => {
    const { shown, overflow } = stackedAvatarsLayout(["a", "b", "c", "d", "e"], 3);
    expect(shown).toEqual(["a", "b", "c"]);
    expect(overflow).toBe(2);
  });

  it("never overflows negative when there are no items", () => {
    const { shown, overflow } = stackedAvatarsLayout([], 3);
    expect(shown).toEqual([]);
    expect(overflow).toBe(0);
  });
});
