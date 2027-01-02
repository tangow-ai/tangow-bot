// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { rpc, t } = vi.hoisted(() => ({ rpc: vi.fn(), t: (text: string) => text }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
vi.mock("./api", () => ({ rpc }));
vi.mock("./i18n", () => ({ useI18n: () => ({ t }) }));
vi.mock("./failure-text", () => ({ failureText: (_: unknown, sentence: string) => sentence }));

import { useLiveVoiceSetup } from "./use-live-voice-setup";

let hook: ReturnType<typeof useLiveVoiceSetup>;
let statuses: Array<(liveProvider: string) => void>;
let saves: () => Promise<{ liveProvider: string }>;
let root: ReturnType<typeof createRoot>;

function Probe() {
  hook = useLiveVoiceSetup();
  return null;
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  statuses = [];
  rpc.mockImplementation((path: string) => {
    if (path === "voice/catalog") return Promise.resolve([]);
    if (path === "voice/setLive") return saves();
    return new Promise((resolve) => {
      statuses.push((liveProvider) => resolve({ liveProvider }));
    });
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("keeps a saved choice over a read that began before it", async () => {
  await act(async () => statuses[0]?.("first"));
  await act(async () => void hook.retry());
  saves = () => Promise.resolve({ liveProvider: "second" });
  await act(async () => void (await hook.choose("second")));
  await act(async () => statuses[1]?.("first"));
  expect(hook.setup?.status.liveProvider).toBe("second");
});

it("says that a save failed and shows what the server still has", async () => {
  await act(async () => statuses[0]?.("first"));
  saves = () => Promise.reject(new Error("refused"));
  await act(async () => {
    const saved = hook.choose("second");
    await vi.waitFor(() => expect(statuses).toHaveLength(2));
    statuses[1]?.("third");
    expect(await saved).toBe(false);
  });
  expect(hook).toMatchObject({
    error: "Could not save",
    saving: false,
    setup: { status: { liveProvider: "third" } },
  });
});
