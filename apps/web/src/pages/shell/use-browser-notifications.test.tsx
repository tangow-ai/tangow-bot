// @vitest-environment jsdom
import type { Bot, ProductEvent } from "@tangow/contracts";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "../../lib/i18n";
import type { ThreadState } from "../../lib/thread-events";
import type { BrowserNotifications } from "./use-browser-notifications";
import { useBrowserNotifications, voiceOnBot } from "./use-browser-notifications";

const shown = vi.fn();
const bots = ["Ada", "Bea"].map((name) => ({ id: name, name, notifyOnFinish: true }) as Bot);
const snapshot: { current: ThreadState | null } = { current: null };
const voice: { current: ReturnType<typeof voiceOnBot> } = { current: undefined };
let notifications: BrowserNotifications;
let root: Root;
let seq = 0;

beforeEach(() => {
  i18n.activate("en");
  shown.mockClear();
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
  function Probe() {
    notifications = useBrowserNotifications({ current: bots }, snapshot, voice);
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function arrives(event: Partial<ProductEvent>, groupNotification = false) {
  shown.mockClear();
  seq += 1;
  const { botId = "Ada" } = event;
  notifications.notifyBrowserForEvent(
    { id: `event-${seq}`, threadId: "thread", botId, seq, payload: {}, ...event } as ProductEvent,
    "thread",
    0,
    true,
    botId,
    true,
    groupNotification,
  );
  return shown.mock.calls.length === 1;
}

it("shows nothing for the bot whose voice is heard, outside a group", () => {
  const fails = (botId: string, group = false) => arrives({ type: "run.failed", botId }, group);
  voice.current = { id: "Ada", silent: false, since: 0 };
  expect(fails("Ada")).toBe(false);
  expect(fails("Bea")).toBe(true);
  expect(fails("Ada", true)).toBe(true);
  // A paused or ended voice names no bot.
  voice.current = undefined;
  expect(fails("Ada")).toBe(true);
});

const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString();
const entry = (second: number, type: string, payload: object, runId?: string) => ({
  id: `entry-${second}`,
  seq: second,
  parentId: "earlier",
  ts: at(second),
  botId: "Ada",
  runId,
  type,
  payload,
});
const message = (second: number, marks: object) =>
  entry(second, "user.message", { blocks: [], source: "app", ...marks });
const typed = (second: number) => message(second, { clientNonce: `typed-${second}` });
const spoken = (second: number) => message(second, { clientNonce: `s-${second}`, voice: true });
const chat = (second: number) => message(second, { voice: true });
const report = (second: number) => entry(second, "helper.report", {});

it.each<[string, ReturnType<typeof entry>[], trigger: string, notified: boolean]>([
  ["a spoken request", [typed(2), spoken(9)], "user", false],
  ["a typed request", [spoken(8), typed(9)], "user", true],
  ["a typed request a spoken one joined", [typed(9), spoken(12)], "user", false],
  ["a typed request, while the voice chats", [typed(9), chat(12)], "user", true],
  ["a spoken request left to a next run", [typed(7), spoken(9)], "follow_up", false],
  ["a helper that wrote back", [spoken(8), report(9)], "follow_up", true],
  ["a routine", [spoken(9)], "routine", true],
  ["a reaction", [spoken(9)], "reaction", true],
  ["a request spoken to an earlier voice", [spoken(4)], "user", true],
])(
  "holds back, over the other apps, only what a silent voice reports: %s",
  (_what, entries, trigger, notified) => {
    const thread = { entries, run: { id: "run", botId: "Ada", trigger, startedAt: at(10) } };
    snapshot.current = thread as unknown as ThreadState;
    voice.current = { id: "Ada", silent: true, since: 5 };
    arrives({ type: "run.started", runId: "run" });
    const reply = entry(
      20,
      "assistant.text",
      { blocks: [{ kind: "text", text: "Done." }], toPerson: true },
      "run",
    );
    const payload = { entries: [reply] };
    expect(arrives({ type: "session.entry.appended", runId: "run", payload })).toBe(notified);
    // The state holds a run no more as its end comes.
    snapshot.current = { ...thread, run: null } as unknown as ThreadState;
    expect(arrives({ type: "run.failed", runId: "run" })).toBe(notified);
    expect(arrives({ type: "run.cancelled", runId: "run" })).toBe(notified);
  },
);

it("notifies of a run it did not see start", () => {
  snapshot.current = { entries: [spoken(9)], run: null } as unknown as ThreadState;
  voice.current = { id: "Ada", silent: true, since: 5 };
  expect(arrives({ type: "run.failed", runId: "run" })).toBe(true);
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
    const live = { phase, silent, since: 5, bot: { id: "Ada" } };
    expect(voiceOnBot(live, afloat)?.id).toBe(named);
  },
);
