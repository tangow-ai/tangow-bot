// @vitest-environment jsdom
import type { Bot, ProductEvent } from "@tangow/contracts";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "../../lib/i18n";
import type { BrowserNotifications } from "./use-browser-notifications";
import { reportingVoice, useBrowserNotifications } from "./use-browser-notifications";

const shown = vi.fn();
const bots = ["Ada", "Bea"].map((name) => ({ id: name, name, notifyOnFinish: true }) as Bot);
const voice: { current: ReturnType<typeof reportingVoice> } = { current: undefined };
let notifications: BrowserNotifications;
let root: Root;
let seq = 0;

beforeEach(() => {
  i18n.activate("en");
  shown.mockClear();
  voice.current = undefined;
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
    notifications = useBrowserNotifications({ current: bots }, voice);
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function arrives(event: Partial<ProductEvent>) {
  shown.mockClear();
  seq += 1;
  const botId = "Ada";
  notifications.notifyBrowserForEvent(
    { id: `event-${seq}`, threadId: "thread", botId, seq, payload: {}, ...event } as ProductEvent,
    "thread",
    0,
    true,
    botId,
    true,
    false,
  );
  return shown.mock.calls.length === 1;
}

/** What the run says: a reply, or a card that asks for `input`. */
function says(runId: string, input?: string) {
  const block = { kind: "ask", text: "Which one?", input };
  const said = input
    ? { type: "assistant.ask", payload: { callId: "call", block } }
    : { type: "assistant.text", payload: { blocks: [{ kind: "text", text: "Done." }] } };
  const at = { id: "entry", seq: 20, parentId: "earlier", ts: "2026-01-01T12:00:00.000Z" };
  const payload = { entries: [{ ...at, botId: "Ada", runId, ...said }] };
  return arrives({ type: "session.entry.appended", runId, payload });
}

it.each([false, true])("holds back only what the voice reports, silent or not (%s)", (silent) => {
  voice.current = { silent, reports: new Set(["asked aloud"]) };
  for (const [runId, notified] of [
    ["asked aloud", false],
    ["routine", true],
  ] as const) {
    expect(says(runId)).toBe(notified);
    expect(says(runId, "text")).toBe(notified);
    expect(arrives({ type: "run.failed", runId })).toBe(notified);
    expect(arrives({ type: "run.cancelled", runId })).toBe(notified);
  }
  // A paused or ended voice reports nothing.
  voice.current = undefined;
  expect(says("asked aloud")).toBe(true);
});

it("notifies of the secret a request asked aloud needs, which a silent voice never shows", () => {
  const reports = new Set(["run"]);
  voice.current = { silent: false, reports };
  expect(says("run", "secret")).toBe(false);
  voice.current = { silent: true, reports };
  expect(says("run", "secret")).toBe(true);
});

it.each([
  ["on", false, false, "open", true],
  ["on", false, false, "held", true],
  ["on", true, false, "open", false],
  ["on", true, true, "open", true],
  ["on", true, true, "held", false],
  ["opening", false, true, "open", false],
  ["paused", false, true, "open", false],
] as const)(
  "counts on the voice only while it is heard, or read over the other apps: %s, silent %s, afloat %s, microphone %s",
  (phase, silent, afloat, microphone, reporting) => {
    const live = { phase, silent, microphone, reports: new Set<string>() };
    expect(Boolean(reportingVoice(live, afloat))).toBe(reporting);
  },
);
