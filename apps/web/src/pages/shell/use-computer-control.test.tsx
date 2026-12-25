// @vitest-environment jsdom
import type { Bot, ComputerStatus } from "@tangow/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ computer: { heartbeat: vi.fn(async () => ({ ok: true })) } }));
vi.mock("../../lib/rpc", () => ({ rpc }));
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));

import { useComputerControl } from "./use-computer-control";

const HOUR_MS = 60 * 60_000;
type Props = Parameters<typeof useComputerControl>[0];

let root: Root;
let visibility: "visible" | "hidden";

const inControl = { controlHolder: "user", controlBotId: "bot" } as const;

function OpenComputer({ computer }: { computer: Partial<ComputerStatus> }) {
  useComputerControl({
    panel: null,
    roster: { activeBotId: { current: "bot" }, inGroup: false } as Props["roster"],
    bot: { id: "bot" } as Bot,
    runStatus: undefined,
    store: { computer, taughtSkills: [] } as unknown as Props["store"],
    screen: {
      computerOpen: true,
      setComputerOpen() {},
      setComputerError() {},
      setComputerErrorFromScreen() {},
    } as unknown as Props["screen"],
    sync: {} as Props["sync"],
  });
  return null;
}

function show(computer: Partial<ComputerStatus> = {}) {
  act(() => root.render(<OpenComputer computer={{ state: "running", ...computer }} />));
}

function turn(next: typeof visibility) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

const heartbeats = () => rpc.computer.heartbeat.mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  rpc.computer.heartbeat.mockClear();
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// `control` as the computer opens, then as the person leaves the page, then once they are away.
it.each([
  { page: "a visible page", seen: "visible", control: [{}, {}, {}], expected: 60 },
  { page: "a hidden page", seen: "hidden", control: [{}, {}, {}], expected: 0 },
  {
    page: "a hidden page after taking control",
    seen: "hidden",
    control: [{}, inControl, inControl],
    expected: 60,
  },
  {
    page: "a hidden page once control ended",
    seen: "hidden",
    control: [inControl, inControl, {}],
    expected: 0,
  },
] as const)("sends $expected heartbeats an hour from $page", ({ seen, control, expected }) => {
  const [opened, leaving, away] = control;
  show(opened);
  show(leaving);
  turn(seen);
  show(away);
  rpc.computer.heartbeat.mockClear();
  vi.advanceTimersByTime(HOUR_MS);
  expect(heartbeats()).toBe(expected);
});

it("keeps the computer awake again as soon as the person comes back", () => {
  show();
  turn("hidden");
  vi.advanceTimersByTime(HOUR_MS);
  rpc.computer.heartbeat.mockClear();

  turn("visible");
  expect(heartbeats()).toBe(1);
  vi.advanceTimersByTime(2 * 60_000);
  expect(heartbeats()).toBe(3);
});

it("does not ping again for a computer update that changes neither state nor control", () => {
  show({ busyBotName: null });
  show({ busyBotName: "Chief" });
  expect(heartbeats()).toBe(1);
});
