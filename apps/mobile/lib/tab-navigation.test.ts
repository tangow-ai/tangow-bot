import { describe, expect, it } from "vitest";
import { coversTabs, selectedTabRoutes } from "./tab-navigation";

const tabs = (index: number, stacks: string[][]) => ({
  name: "(tabs)",
  state: {
    index,
    routes: stacks.map((names, i) => ({
      name: ["(home)", "(your-turn)", "(search)"][i]!,
      state: { routes: names.map((name) => ({ name, params: { botId: `${name}-bot` } })) },
    })),
  },
});

describe("tab navigation state", () => {
  it("reads the selected tab's stack under the root stack", () => {
    const root = { index: 0, routes: [tabs(1, [["index"], ["your-turn", "thread"], ["search"]])] };
    expect(selectedTabRoutes(root).map((route) => route.name)).toEqual(["your-turn", "thread"]);
    expect(coversTabs(root)).toBe(false);
  });

  it("sees a sheet or the bot page covering the tabs", () => {
    const root = {
      index: 2,
      routes: [
        tabs(0, [["index", "thread"], ["your-turn"], ["search"]]),
        { name: "bot" },
        { name: "run-report" },
      ],
    };
    expect(coversTabs(root)).toBe(true);
    expect(selectedTabRoutes(root).map((route) => route.name)).toEqual(["index", "thread"]);
  });

  it("has no tab stack before the tabs exist", () => {
    expect(selectedTabRoutes({ routes: [{ name: "sign-in" }] })).toEqual([]);
    expect(coversTabs(undefined)).toBe(false);
  });
});
