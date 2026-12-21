import { describe, expect, it } from "vitest";
import type { OrganizeGeometry } from "./organize-geometry";
import { landingTop, restingTop, slotAt, stepSlot } from "./organize-geometry";

// 0 Projects (heading), 1 writer, 2 Ops (heading), 3 scout, 4 ads: a heading carries 24 of air.
const geometry = (slots: number[]): OrganizeGeometry => ({
  keys: ["projects", "writer", "ops", "scout", "ads"],
  tops: [0, 68, 116, 184, 232],
  heights: [68, 48, 68, 48, 48],
  starts: [24, 0, 24, 0, 0],
  slots,
});
const every = geometry([0, 1, 2, 3, 4]);

describe("slotAt", () => {
  it("keeps a card that has not moved in its own place", () => {
    expect(slotAt(every, 2, 0)).toBe(2);
  });

  it("moves down past a row once the card's bottom edge passes its middle", () => {
    // Projects' bottom edge at 78 passes writer's middle (24), not Ops' content middle (94).
    expect(slotAt(every, 0, 10)).toBe(1);
    expect(slotAt(every, 0, 30)).toBe(2);
  });

  it("moves up past a row once the card's top edge passes its middle", () => {
    // scout's top edge at 164 is still below Ops' content middle (162), then above it.
    expect(slotAt(every, 3, -20)).toBe(3);
    expect(slotAt(every, 3, -30)).toBe(2);
  });

  it("snaps a refused place to the nearest allowed one", () => {
    expect(slotAt(geometry([0, 3, 4]), 0, 30)).toBe(3);
  });
});

describe("landingTop", () => {
  it.each([0, 3])("lands row %i exactly in the space the other rows open", (active) => {
    const others = every.keys.map((_, i) => i).filter((i) => i !== active);
    for (let slot = 0; slot <= others.length; slot += 1) {
      const top = landingTop(every, active, slot);
      const before = others[slot - 1];
      const after = others[slot];
      if (before !== undefined) {
        expect(restingTop(every, before, active, slot) + every.heights[before]!).toBe(top);
      } else {
        expect(top).toBe(0);
      }
      if (after !== undefined) {
        expect(restingTop(every, after, active, slot)).toBe(top + every.heights[active]!);
      }
    }
  });
});

describe("stepSlot", () => {
  it.each([
    ["steps down to the next allowed place", 0, 1, 3],
    ["steps up to the previous allowed place", 4, -1, 3],
    ["does nothing above the first place", 0, -1, null],
    ["does nothing below the last place", 4, 1, null],
  ] as const)("%s", (_, from, step, expected) => {
    expect(stepSlot([0, 3, 4], from, step)).toBe(expected);
  });
});
