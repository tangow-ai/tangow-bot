import type { Bot } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import {
  botPageFor,
  conversationAway,
  conversationHidden,
  pageBotOf,
  panelSizeFor,
  threadJumpLocation,
} from "./layout";

describe("panelSizeFor", () => {
  it("widens the bot panel for long text, routines, memory documents and skills only", () => {
    expect(panelSizeFor("bot", { tab: "settings", detail: { kind: "instructions" } })).toBe("wide");
    expect(panelSizeFor("bot", { tab: "settings", detail: { kind: "description" } })).toBe("wide");
    expect(
      panelSizeFor("bot", { tab: "routines", detail: { kind: "routine", routineId: "r" } }),
    ).toBe("wide");
    expect(panelSizeFor("bot", { tab: "routines", detail: { kind: "routine-new" } })).toBe("wide");
    expect(
      panelSizeFor("bot", { tab: "knowledge", detail: { kind: "memory", documentId: "d" } }),
    ).toBe("wide");
    expect(
      panelSizeFor("bot", { tab: "knowledge", detail: { kind: "skill", skillId: null } }),
    ).toBe("wide");
    expect(panelSizeFor("bot", { tab: "settings", detail: { kind: "model" } })).toBe("default");
    expect(panelSizeFor("bot", { tab: "settings", detail: null })).toBe("default");
  });

  it("keeps every other panel at the default width, whatever the bot page last showed", () => {
    const wideView = { tab: "settings" as const, detail: { kind: "instructions" as const } };
    expect(panelSizeFor("computer", wideView)).toBe("default");
    expect(panelSizeFor("group-settings", wideView)).toBe("default");
    expect(panelSizeFor(null, wideView)).toBe("default");
  });
});

describe("botPageFor", () => {
  it("opens the header on Activity and the settings entries on Settings", () => {
    expect(botPageFor("header")).toEqual({ tab: "activity", detail: null });
    expect(botPageFor("gear")).toEqual({ tab: "settings", detail: null });
    expect(botPageFor("menu")).toEqual({ tab: "settings", detail: null });
    expect(botPageFor("slash")).toEqual({ tab: "settings", detail: null });
  });

  it("opens the settings entries on Activity while the bot has no instructions", () => {
    const fresh = { instructions: "" };
    expect(botPageFor("gear", fresh)).toEqual({ tab: "activity", detail: null });
    expect(botPageFor("menu", fresh)).toEqual({ tab: "activity", detail: null });
    expect(botPageFor("slash", fresh)).toEqual({ tab: "activity", detail: null });
    expect(botPageFor("gear", { instructions: "Answer briefly." })).toEqual({
      tab: "settings",
      detail: null,
    });
  });
});

describe("threadJumpLocation", () => {
  it("lands a bot thread or a group thread on one message", () => {
    expect(threadJumpLocation({ botId: "bot-1", groupId: null, messageId: "m-1" })).toEqual({
      pathname: "/app/bot-1",
      search: "?m=m-1",
    });
    expect(threadJumpLocation({ botId: "bot-1", groupId: "g-1", messageId: "m-2" })).toEqual({
      pathname: "/app/g/g-1",
      search: "?m=m-2",
    });
    expect(threadJumpLocation({ botId: "bot-1", messageId: null })).toEqual({
      pathname: "/app/bot-1",
      search: undefined,
    });
  });

  it("carries the routine a search hit opens", () => {
    expect(threadJumpLocation({ botId: "bot-1", routineId: "r-1" })).toEqual({
      pathname: "/app/bot-1",
      search: "?routine=r-1",
    });
  });
});

describe("pageBotOf", () => {
  const bot = (id: string, isOwner = true) => ({ id, isOwner }) as Bot;
  const [alpha, beta, scout] = [bot("alpha"), bot("beta"), bot("scout")];

  it("shows the thread's bot until an archived bot is picked", () => {
    expect(pageBotOf(null, [alpha, beta], [scout], alpha)).toBe(alpha);
    expect(pageBotOf("scout", [alpha, beta], [scout], alpha)).toBe(scout);
  });

  it("keeps the picked bot once restored, and shows no page once it is deleted", () => {
    expect(pageBotOf("scout", [alpha, scout], [], alpha)).toBe(scout);
    expect(pageBotOf("scout", [alpha], [], alpha)).toBeUndefined();
  });

  it("shows no page for a bot shared with you, open or picked", () => {
    const shared = bot("shared", false);
    expect(pageBotOf(null, [alpha, shared], [], shared)).toBeUndefined();
    expect(pageBotOf("shared", [alpha, shared], [], alpha)).toBeUndefined();
  });
});

describe("conversationAway", () => {
  const shown = {
    mobileSidebarOpen: false,
    library: { open: false },
    yourTurn: { open: false, peek: null },
  };
  it.each([
    ["nothing", {}, false],
    ["the phone's bot list", { mobileSidebarOpen: true }, true],
    ["the Library", { library: { open: true } }, true],
    ["Your turn", { yourTurn: { open: true, peek: null } }, true],
    ["Your turn beside the conversation", { yourTurn: { open: true, peek: "bot" } }, false],
  ])("with %s open", (_page, change, away) => {
    expect(conversationAway({ ...shown, ...change })).toBe(away);
  });
});

describe("conversationHidden", () => {
  const shown: Parameters<typeof conversationHidden>[0] = {
    phone: false,
    panels: { panelCoversColumn: false },
    screen: { computerOpen: false },
    control: { booting: false },
    overlays: {
      settingsOpen: false,
      customizeOpen: false,
      peerConversation: null,
      mediaOpen: false,
    },
  };
  const settings = { ...shown.overlays, settingsOpen: true };
  const customize = { ...shown.overlays, customizeOpen: true };
  const peer = { peerBotId: "b", peerBotName: "Beta" };

  it.each([
    ["nothing", {}, false],
    ["a panel over the column", { panels: { panelCoversColumn: true } }, true],
    ["the computer", { screen: { computerOpen: true } }, true],
    ["the computer's boot screen", { control: { booting: true } }, true],
    ["an exchange between bots", { overlays: { ...shown.overlays, peerConversation: peer } }, true],
    [
      "an image or a widget on the whole screen",
      { overlays: { ...shown.overlays, mediaOpen: true } },
      true,
    ],
    ["settings on a phone", { phone: true, overlays: settings }, true],
    ["settings over a desktop window", { overlays: settings }, false],
    ["Customize on a phone", { phone: true, overlays: customize }, true],
    ["Customize over a desktop window", { overlays: customize }, false],
  ])("with %s open", (_surface, change, hidden) => {
    expect(conversationHidden({ ...shown, ...change })).toBe(hidden);
  });
});
