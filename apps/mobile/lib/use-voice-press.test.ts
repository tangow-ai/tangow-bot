// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { AppStateStatus } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  state: "active" as AppStateStatus,
  listeners: new Set<(state: AppStateStatus) => void>(),
  answers: [] as Array<(status: { live: boolean }) => void>,
  push: vi.fn(),
  dismissAll: vi.fn(),
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return {
    router: { dismissAll: phone.dismissAll },
    useRouter: () => ({ push: phone.push }),
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return phone.state;
    },
    addEventListener: (_type: string, listener: (state: AppStateStatus) => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
}));
vi.mock("./api", () => ({
  rpc: () => new Promise((resolve) => phone.answers.push(resolve)),
}));

import { useVoicePress } from "./use-voice-press";
import { requestVoice, returnToVoice } from "./voice-request";

const start = vi.fn();
let press: (() => void) | undefined;
let root: ReturnType<typeof createRoot>;

type Shown = { id?: string; blocked?: boolean; voiceOn?: boolean };

function Probe({ id = "bot", blocked = false, voiceOn = false }: Shown) {
  press = useVoicePress({ bot: { id, name: "Ada" }, voiceOn, blocked, start });
  return null;
}

/** Shows the conversation, as opening it or coming back to it does. */
async function show(shown: Shown = {}) {
  root = createRoot(document.createElement("div"));
  await render(shown);
}

async function render(shown: Shown) {
  await act(async () => root.render(createElement(Probe, shown)));
}

async function answer(live: boolean) {
  await act(async () => phone.answers.shift()?.({ live }));
}

async function become(state: AppStateStatus) {
  phone.state = state;
  await act(async () => {
    for (const listener of phone.listeners) listener(state);
  });
}

async function connect() {
  requestVoice("bot");
  const returned = returnToVoice();
  phone.answers.shift()?.({ live: true });
  await returned;
  expect(phone.dismissAll).toHaveBeenCalledOnce();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  Object.assign(phone, { state: "active", answers: [] });
  phone.listeners.clear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("leads to the voice mode settings while no service is connected, and starts nothing", async () => {
  await show();
  expect(press).toBeUndefined();
  await answer(false);
  press?.();
  expect(phone.push).toHaveBeenCalledWith({ pathname: "/voice-live", params: { name: "Ada" } });
  expect(start).not.toHaveBeenCalled();
});

it("is not offered while the bot works", async () => {
  await show({ blocked: true });
  await answer(true);
  expect(press).toBeUndefined();
});

it("waits for the status being read again, unless the person leaves the app", async () => {
  await show();
  await answer(true);
  for (const state of ["active", "inactive"] as const) {
    await render({ voiceOn: true });
    await render({});
    await act(async () => press?.());
    expect(start).not.toHaveBeenCalled();
    phone.state = state;
    await answer(true);
    if (state === "active") expect(start).toHaveBeenCalledOnce();
    start.mockClear();
  }
  await become("active");
  expect(start).not.toHaveBeenCalled();
});

it("forgets a press once the person left the app, even if the answer comes after their return", async () => {
  await show();
  await answer(true);
  await render({ voiceOn: true });
  await render({});
  await act(async () => press?.());
  await become("background");
  await become("active");
  await answer(true);
  expect(start).not.toHaveBeenCalled();
});

it("starts by itself once a service was connected, and only then", async () => {
  requestVoice("bot");
  await show();
  await answer(true);
  expect(start).not.toHaveBeenCalled();
  await act(async () => root.unmount());

  await connect();
  await show();
  expect(start).not.toHaveBeenCalled();
  await answer(true);
  expect(start).toHaveBeenCalledOnce();
});

it.each([
  { back: "a minute", ms: 60_000, starts: 1 },
  { back: "an hour", ms: 3_600_000, starts: 0 },
])(
  "after a sign-in ends behind the app, starts $starts voice $back later",
  async ({ ms, starts }) => {
    await connect();
    phone.state = "background";
    await show();
    await answer(true);
    expect(start).not.toHaveBeenCalled();
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + ms);
    await become("active");
    now.mockRestore();
    expect(start).toHaveBeenCalledTimes(starts);
  },
);

it("starts nothing in another conversation, nor later in its own", async () => {
  await connect();
  await show({ id: "other" });
  await answer(true);
  await act(async () => root.unmount());
  await show();
  await answer(true);
  expect(start).not.toHaveBeenCalled();
});

it("keeps the person in Settings after a connection that gives no voice", async () => {
  await show();
  requestVoice("bot");
  const returned = returnToVoice();
  phone.answers.pop()?.({ live: false });
  await returned;
  expect(phone.dismissAll).not.toHaveBeenCalled();
});
