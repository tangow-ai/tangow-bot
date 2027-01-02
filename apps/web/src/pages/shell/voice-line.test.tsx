// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const catalog = vi.hoisted(() => vi.fn());
vi.mock("../../lib/rpc", () => ({ rpc: { voice: { catalog } } }));
vi.mock("@lingui/core/macro", () => ({}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: string[]) => String.raw({ raw: parts }, ...values),
  }),
}));

import type { Voice } from "./use-voice";
import { useVoiceLine } from "./use-voice-line";
import { VoiceLine } from "./voice-line";

type Line = NonNullable<Voice["line"]>;
let container: HTMLElement;
let root: Root;
const onFix = vi.fn();

function Probe({ line }: { line: Line }) {
  const copy = useVoiceLine(line);
  return copy ? <VoiceLine line={copy} onFix={onFix} /> : null;
}

const show = (end: Line["end"], provider?: string) =>
  act(async () => root.render(<Probe line={{ botId: "A", end, provider, here: true }} />));
const sentence = () => container.querySelector("p")?.textContent;
const button = () => container.querySelector("button");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  catalog.mockReset().mockResolvedValue([
    { id: "openai", name: "OpenAI", live: { name: "ChatGPT", subscription: "openai-codex" } },
    { id: "gemini", name: "Google Gemini", live: { name: "Google Gemini" } },
  ]);
  onFix.mockReset();
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const chatGpt = { key: "model:openai-codex", title: "ChatGPT" };
const gemini = { key: "voice:gemini", title: "Google Gemini" };

it.each([
  ["refused", "openai", "Argh, ChatGPT is no longer connected", "Reconnect", chatGpt],
  ["refused", "gemini", "Argh, Google Gemini is no longer connected", "Reconnect", gemini],
  [
    "quota",
    "openai",
    "Argh, you've hit your ChatGPT voice limit",
    "Change service",
    "voiceSettings",
  ],
] as const)("names the service and repairs %s on %s", async (end, provider, text, label, opens) => {
  await show(end, provider);
  expect(sentence()).toBe(text);
  expect(button()?.textContent).toBe(label);
  await act(async () => button()?.click());
  expect(onFix).toHaveBeenCalledExactlyOnceWith(opens);
});

it.each([
  ["unavailable", "a browser", "Argh, voice couldn't start"],
  ["noMicrophone", "a browser", "Argh, no microphone found"],
  ["blocked", "a browser", "Argh, allow the microphone in your browser"],
  ["blocked", "an older desktop app", "Argh, the microphone is blocked for Tangow"],
] as const)("says %s in %s, without a button", async (end, where, text) => {
  if (where === "an older desktop app") vi.stubGlobal("tangowDesktop", {});
  await show(end, "openai");
  expect(sentence()).toBe(text);
  expect(button()).toBeNull();
});

it("leads a blocked microphone to the Mac's settings when the app can open them", async () => {
  vi.stubGlobal("tangowDesktop", { openMicrophoneSettings: vi.fn() });
  await show("blocked", "openai");
  expect(sentence()).toBe("Argh, the microphone is blocked for Tangow");
  expect(button()?.textContent).toBe("Open Mac settings");
  await act(async () => button()?.click());
  expect(onFix).toHaveBeenCalledExactlyOnceWith("microphoneSettings");
});

it.each([
  ["cannot be read", () => catalog.mockRejectedValue(new Error("offline"))],
  ["no longer lists the service", () => catalog.mockResolvedValue([])],
])("says only that the voice could not start when the catalog %s", async (_why, change) => {
  change();
  await show("refused", "openai");
  expect(sentence()).toBe("Argh, voice couldn't start");
  expect(button()).toBeNull();
});

it("says nothing until the catalog names the service", async () => {
  catalog.mockReturnValue(new Promise(() => undefined));
  await show("refused", "openai");
  expect(container.textContent).toBe("");
});
