import { afterEach, describe, expect, it } from "vitest";
import { redirectSystemPath } from "../app/+native-intent";
import type { NavState } from "./tab-navigation";
import {
  botInTabs,
  chatAction,
  chatRoute,
  clearPendingChat,
  coversTabs,
  pendingChat,
  selectedTabRoutes,
} from "./tab-navigation";

const tabs = (index: number, stacks: string[][]) => ({
  name: "(tabs)",
  state: {
    index,
    routes: stacks.map((names, i) => ({
      name: ["(home)", "(your-turn)", "(search)", "(primary)"][i]!,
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

  it("names the bot whose conversation is open, covered or not, primary tab included", () => {
    const open = (tab: number, ...over: string[]) =>
      botInTabs({
        index: over.length,
        routes: [
          tabs(tab, [["index", "thread"], ["your-turn"], ["thread", "group-thread"], ["index"]]),
          ...over.map((name) => ({ name, params: { botId: "covering" } })),
        ],
      });
    expect(open(0)).toBe("thread-bot");
    expect(open(0, "account")).toBe("thread-bot");
    expect(open(3)).toBe("index-bot");
    expect(open(2)).toBeUndefined();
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
    expect(chatRoute(root, { pathname: "/thread", params: { botId: "b1" } })).toEqual({
      pathname: "/(tabs)/(your-turn)/thread",
      params: { botId: "b1" },
    });
    expect(chatRoute(undefined, { pathname: "/thread", params: { botId: "b1" } })).toMatchObject({
      screen: "(home)",
    });
  });

  it("opens a direct message at the primary root, even under a sheet", () => {
    const root = {
      routes: [tabs(1, [["index"], ["your-turn", "thread"]]), { name: "run-report" }],
    };
    const to = { pathname: "/thread", params: { botId: "chief", messageId: "source" } } as const;
    const first = chatRoute(root, to, "chief");
    expect(first).toMatchObject({
      screen: "(primary)",
      params: { screen: "index", params: { messageId: "source" } },
    });
    // Opening the same result after scrolling away must trigger another jump.
    expect(chatRoute(root, to, "chief")).not.toEqual(first);
  });

  it.each([
    { pathname: "/thread", params: { botId: "other" } },
    { pathname: "/group-thread", params: { groupId: "channel", botId: "chief" } },
  ] as const)("opens $pathname from the primary tab over Home's own chats, only once", (to) => {
    const home = [
      { name: "index", key: "list" },
      { name: "thread", key: "draft", params: { botId: "writer" } },
    ];
    const from = (routes: NavState["routes"]) => ({
      routes: [
        {
          name: "(tabs)",
          state: {
            index: 1,
            routes: [{ name: "(home)", state: { routes } }, { name: "(primary)" }],
          },
        },
      ],
    });
    const name = to.pathname.slice(1);
    // The same keys keep Home's chats mounted, drafts included.
    expect(chatRoute(from(home), to, "chief")).toEqual({
      screen: "(home)",
      params: { state: { routes: [...home, { name, params: to.params }] } },
    });
    // The same message again is a new jump, in the space the chat already had.
    const message = { ...to, params: { ...to.params, messageId: "source" } };
    const params = { ...message.params, spaceId: "work", jumpId: "earlier" };
    const open = { name, key: "open", params };
    expect(chatRoute(from([...home, open]), message, "chief")).toEqual({
      screen: "(home)",
      params: {
        state: {
          routes: [
            ...home,
            { ...open, params: { ...params, jumpId: expect.not.stringMatching("earlier") } },
          ],
        },
      },
    });
  });

  it("does not count onboarding screens as covering tabs that do not exist yet", () => {
    expect(coversTabs({ index: 1, routes: [{ name: "sign-in" }, { name: "onboarding" }] })).toBe(
      false,
    );
  });
});

describe("native chat links", () => {
  afterEach(clearPendingChat);

  it("stacks a link over another conversation, whose draft stays, and reuses the same one", () => {
    const params = { botId: "writer" };
    const root = {
      routes: [
        {
          name: "(tabs)",
          state: {
            routes: [
              {
                name: "(home)",
                state: { routes: [{ name: "index" }, { name: "thread", params }] },
              },
            ],
          },
        },
      ],
    };
    expect(chatAction(root, { pathname: "/thread", params }, "navigate")).toBe("navigate");
    for (const to of [
      { pathname: "/thread", params: { botId: "other" } },
      { pathname: "/group-thread", params: { groupId: "team", botId: "writer" } },
    ] as const) {
      expect(chatAction(root, to, "navigate")).toBe("push");
    }
  });

  it("keeps a requested widget change for the primary tab", () => {
    const to = { pathname: "/thread", params: { botId: "chief", editWidget: "Add rain" } } as const;
    expect(chatRoute(undefined, to, "chief")).toEqual({
      screen: "(primary)",
      params: { screen: "index", params: { editWidget: "Add rain" } },
    });
  });

  it("keeps a cold message link for the inbox and replaces it on the next tap", () => {
    expect(
      redirectSystemPath({ path: "tangow:///thread?botId=chief&messageId=first", initial: true }),
    ).toBe("/");
    expect(pendingChat()?.to.params).toMatchObject({ botId: "chief", messageId: "first" });
    expect(
      redirectSystemPath({ path: "tangow://thread?botId=chief&messageId=next", initial: false }),
    ).toBeNull();
    expect(pendingChat()?.to.params.messageId).toBe("next");
  });

  it("retains a channel's space and leaves unrelated links to Expo", () => {
    const path = "tangow:///run-report?botId=chief";
    expect(redirectSystemPath({ path, initial: true })).toBe(path);
    expect(pendingChat()).toBeNull();
    redirectSystemPath({
      path: "tangow://group-thread?botId=chief&groupId=team&spaceId=work",
      initial: false,
    });
    expect(pendingChat()?.to).toMatchObject({
      pathname: "/group-thread",
      params: { groupId: "team", spaceId: "work" },
    });
  });
});
