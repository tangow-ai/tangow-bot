import { describe, expect, it } from "vitest";
import type { RailEffect, RailView } from "./rail-state";
import { railEffect, railThumb } from "./rail-state";

const open: RailView = { tab: "home", collapsed: false, primaryMarked: false };
const hidden: RailView = { tab: "home", collapsed: true, primaryMarked: false };
const primary: RailView = { tab: "home", collapsed: false, primaryMarked: true };
const yourTurn: RailView = { tab: "your-turn", collapsed: false, primaryMarked: false };

// The gesture table of the spec, row by row: Home with the column open, Home with it hidden,
// and Your turn.
const table: [string, Parameters<typeof railEffect>, RailEffect][] = [
  ["Home click hides an open column", [open, "home", "click"], { collapsed: true }],
  ["Home click shows a hidden column", [hidden, "home", "click"], { collapsed: false }],
  ["Home click leaves Your turn", [yourTurn, "home", "click"], { yourTurn: "hide" }],
  ["Home click on the primary's thread keeps the column", [primary, "home", "click"], {}],
  [
    "Home click on the primary's thread shows a hidden column",
    [{ ...primary, collapsed: true }, "home", "click"],
    { collapsed: false },
  ],
  ["⌘1 with the column open does nothing", [open, "home", "key"], {}],
  ["⌘1 shows a hidden column", [hidden, "home", "key"], { collapsed: false }],
  [
    "⌘1 leaves Your turn and shows the column",
    [{ ...yourTurn, collapsed: true }, "home", "key"],
    { yourTurn: "hide", collapsed: false },
  ],
  ["Your turn opens from Home", [open, "your-turn", "click"], { yourTurn: "show" }],
  ["⌘2 opens Your turn with the column hidden", [hidden, "your-turn", "key"], { yourTurn: "show" }],
  ["Your turn again does nothing", [yourTurn, "your-turn", "click"], {}],
  ["⌃⌘S hides the column", [open, "toggle-column", "key"], { collapsed: true }],
  ["⌃⌘S shows the column", [hidden, "toggle-column", "key"], { collapsed: false }],
  ["⌃⌘S on Your turn does nothing", [yourTurn, "toggle-column", "key"], {}],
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
