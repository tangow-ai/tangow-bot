// @vitest-environment jsdom
import type { ThreadEntry } from "@tangow/contracts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ stored: new Map<string, string>(), service: null as unknown }));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
vi.mock("./session-store", () => ({
  getItemAsync: async (key: string) => phone.stored.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phone.stored.set(key, value),
}));
vi.mock("./phone-voice", () => ({ useVoiceService: () => phone.service }));

import { useVoiceNotice } from "./use-voice-notice";

const said = { seq: 2, type: "user.message", payload: { voice: true } };
const reply = { seq: 3, type: "bot.text", payload: {} };
const old = [
  { ...said, seq: 0 },
  { ...reply, seq: 1 },
] as unknown as ThreadEntry[];
const answered = [...old, said, reply] as unknown as ThreadEntry[];

let root: ReturnType<typeof createRoot>;
let shown: string | undefined;

function Probe(props: { userId: string; entries: ThreadEntry[]; atEnd: boolean }) {
  shown = useVoiceNotice({ botId: "bot", ...props });
  return null;
}

async function show(userId: string, entries: ThreadEntry[], atEnd = true) {
  await act(async () => root.render(createElement(Probe, { userId, entries, atEnd })));
  return shown;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  phone.stored.clear();
  phone.service = { id: "fake", name: "Fake", company: "Acme" };
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("names the company until the bot answers aloud, once per person and service", async () => {
  expect(await show("ada", old)).toBe("Acme");
  expect(await show("ada", answered)).toBeUndefined();

  expect(await show("grace", answered)).toBe("Acme");
  expect(await show("ada", answered)).toBeUndefined();
  phone.service = { id: "other", name: "Other", company: "Umbrella" };
  expect(await show("ada", answered)).toBe("Umbrella");
});

it("stays when the answer came while an older page hid the line", async () => {
  expect(await show("ada", old, false)).toBe("Acme");
  await show("ada", answered, false);
  expect(await show("ada", answered)).toBe("Acme");
});
