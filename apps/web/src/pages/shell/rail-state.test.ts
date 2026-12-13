import { describe, expect, it } from "vitest";
import type { RailEffect, RailView } from "./rail-state";
import { railEffect, railThumb } from "./rail-state";

const open: RailView = { tab: "home", collapsed: false, primaryMarked: false };
const hidden: RailView = { tab: "home", collapsed: true, primaryMarked: false };
const primary: RailView = { tab: "home", collapsed: false, primaryMarked: true };
const yourTurn: RailView = { tab: "your-turn", collapsed: false, primaryMarked: false };

// The gesture table of the spec, row by row: Home with the column open, Home with it hidden,
// and Your turn.
// The click rows of the spec's gesture table: Home with the column open, Home with it hidden,
// and Your turn.
const table: [string, Parameters<typeof railEffect>, RailEffect][] = [
  ["Home hides an open column", [open, "home"], { collapsed: true }],
  ["Home shows a hidden column", [hidden, "home"], { collapsed: false }],
  ["Home leaves Your turn", [yourTurn, "home"], { yourTurn: "hide" }],
  ["Home on the primary's thread keeps the column", [primary, "home"], {}],
  [
    "Home on the primary's thread shows a hidden column",
    [{ ...primary, collapsed: true }, "home"],
    { collapsed: false },
  ],
  ["Your turn opens from Home", [open, "your-turn"], { yourTurn: "show" }],
  ["Your turn opens with the column hidden", [hidden, "your-turn"], { yourTurn: "show" }],
  ["Your turn again does nothing", [yourTurn, "your-turn"], {}],
];

describe("railEffect", () => {
  it.each(table)("%s", (_name, args, effect) => {
    expect(railEffect(...args)).toEqual(effect);
  });
});

describe("railThumb", () => {
  it("sits under the active tab, and hides while the rail marks the primary bot", () => {
    expect(railThumb(open)).toBe("home");
    expect(railThumb(primary)).toBeNull();
    expect(railThumb({ ...yourTurn, primaryMarked: true })).toBe("your-turn");
  });
});
