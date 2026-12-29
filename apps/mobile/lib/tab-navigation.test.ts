import { describe, expect, it } from "vitest";
import { coversTabs, inSelectedTab, selectedTabRoutes } from "./tab-navigation";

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

  it("names the selected tab in a chat's href, so a closing sheet does not send it to Home", () => {
    const root = {
      index: 1,
      routes: [tabs(1, [["index"], ["your-turn"], ["search"]]), { name: "new" }],
    };
    expect(inSelectedTab(root, { pathname: "/thread", params: { botId: "b1" } })).toEqual({
      pathname: "/(tabs)/(your-turn)/thread",
      params: { botId: "b1" },
    });
    expect(inSelectedTab({ routes: [{ name: "sign-in" }] }, { pathname: "/thread" })).toEqual({
      pathname: "/thread",
    });
  });

  it("does not count onboarding screens as covering tabs that do not exist yet", () => {
    expect(coversTabs({ index: 1, routes: [{ name: "sign-in" }, { name: "onboarding" }] })).toBe(
      false,
    );
  });
});
