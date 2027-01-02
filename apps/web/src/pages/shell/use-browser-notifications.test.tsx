// @vitest-environment jsdom
import type { Bot, ProductEvent } from "@tangow/contracts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { i18n } from "../../lib/i18n";
import type { BrowserNotifications } from "./use-browser-notifications";
import { useBrowserNotifications, voiceOnBot } from "./use-browser-notifications";

afterEach(() => vi.unstubAllGlobals());

it("shows nothing for the bot whose voice is on, outside a group", () => {
  i18n.activate("en");
  const shown = vi.fn();
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(title: string) {
        shown(title);
      }
    },
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const bots = ["Ada", "Bea"].map((name) => ({ id: name, name, notifyOnFinish: true }) as Bot);
  const voiceOnBot: { current: string | undefined } = { current: "Ada" };
  let notifications!: BrowserNotifications;
  function Probe() {
    notifications = useBrowserNotifications({ current: bots }, voiceOnBot);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));

  function notify(botId: string, groupNotification = false) {
    const seq = shown.mock.calls.length + 1;
    notifications.notifyBrowserForEvent(
      {
        id: `${botId}-${seq}-${groupNotification}`,
        type: "run.failed",
        botId,
        threadId: "thread",
        seq,
        payload: {},
      } as unknown as ProductEvent,
      "thread",
      0,
      true,
      botId,
      true,
      groupNotification,
    );
    return shown.mock.calls.length;
  }

  expect(notify("Ada")).toBe(0);
  expect(notify("Bea")).toBe(1);
  expect(notify("Ada", true)).toBe(2);
  // A paused or ended voice names no bot.
  voiceOnBot.current = undefined;
  expect(notify("Ada")).toBe(3);
  act(() => root.unmount());
});

it.each([
  ["on", false, false, "Ada"],
  ["on", true, false, undefined],
  ["on", true, true, "Ada"],
  ["opening", false, true, undefined],
  ["paused", false, true, undefined],
] as const)(
  "names the voice's bot only while it is heard, or read over the other apps: %s, silent %s, afloat %s",
  (phase, silent, afloat, named) => {
    expect(voiceOnBot({ phase, silent, bot: { id: "Ada" } }, afloat)).toBe(named);
  },
);
