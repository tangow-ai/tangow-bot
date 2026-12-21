import { describe, expect, it } from "vitest";
import type { RailEffect, RailView } from "./rail-state";
import { railEffect, railThumb } from "./rail-state";

const open: RailView = { tab: "home", collapsed: false, primaryMarked: false, homeChat: true };
const hidden: RailView = { ...open, collapsed: true };
const primary: RailView = { ...open, primaryMarked: true };
const yourTurn: RailView = { ...open, tab: "your-turn" };
const library: RailView = { ...open, tab: "library" };
const primaryAlone: RailView = { ...primary, homeChat: false };

// The rows of the spec's gesture table: Home with the column open, Home with it hidden,
// away from Home, and Your turn.
const table: [string, Parameters<typeof railEffect>, RailEffect][] = [
  ["Home hides an open column", [open, "home"], { collapsed: true }],
  ["Home shows a hidden column", [hidden, "home"], { collapsed: false }],
  ["Home leaves Your turn for its last conversation", [yourTurn, "home"], { home: true }],
  ["Home leaves the primary's thread for its last conversation", [primary, "home"], { home: true }],
  [
    "Home leaves the primary's thread with the column still hidden",
    [{ ...primary, collapsed: true }, "home"],
    { home: true },
  ],
  [
    "Home hides the column on the primary's thread with no other chat",
    [primaryAlone, "home"],
    { collapsed: true },
  ],
  [
    "Home shows the column on the primary's thread with no other chat",
    [{ ...primaryAlone, collapsed: true }, "home"],
    { collapsed: false },
  ],
  [
    "Home leaves Your turn with no other chat",
    [{ ...yourTurn, homeChat: false }, "home"],
    { home: true },
  ],
  ["Your turn opens from Home", [open, "your-turn"], { yourTurn: "show" }],
  ["Your turn opens with the column hidden", [hidden, "your-turn"], { yourTurn: "show" }],
  ["Your turn again does nothing", [yourTurn, "your-turn"], {}],
  ["The Library opens from Home", [open, "library"], { library: "show" }],
  ["The Library opens from Your turn", [yourTurn, "library"], { library: "show" }],
  ["The Library again does nothing", [library, "library"], {}],
  ["Home leaves the Library for its last conversation", [library, "home"], { home: true }],
  // The keyboard rows: ⌘1 never hides the column, ⌃⌘S does.
  ["⌘1 on Home leaves an open column", [open, "home", "key"], {}],
  ["⌘1 on Home shows a hidden column", [hidden, "home", "key"], { collapsed: false }],
  ["⌘1 leaves Your turn for its last conversation", [yourTurn, "home", "key"], { home: true }],
  [
    "⌘1 leaves the primary's thread for its last conversation",
    [primary, "home", "key"],
    { home: true },
  ],
  ["⌘2 opens Your turn", [open, "your-turn", "key"], { yourTurn: "show" }],
  ["⌃⌘S hides an open column", [open, "toggle-column", "key"], { collapsed: true }],
  ["⌃⌘S shows a hidden column", [hidden, "toggle-column", "key"], { collapsed: false }],
  [
    "⌃⌘S hides the column on the primary's thread",
    [primary, "toggle-column", "key"],
    { collapsed: true },
  ],
  ["⌃⌘S does nothing on Your turn", [yourTurn, "toggle-column", "key"], {}],
  ["⌘3 opens the Library", [open, "library", "key"], { library: "show" }],
  ["⌃⌘S does nothing on the Library", [library, "toggle-column", "key"], {}],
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
