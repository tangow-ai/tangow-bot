// @vitest-environment jsdom
import { ORPCError } from "@orpc/client";
import { createSaveStore } from "@tangow/core";
import { SaveStoreProvider } from "@tangow/ui-web";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({
  voice: {
    catalog: vi.fn(),
    credentials: vi.fn(),
    status: vi.fn(),
    setLive: vi.fn(),
    setVoice: vi.fn(),
    voices: vi.fn(),
  },
}));
const speaker = vi.hoisted(() => ({ speak: vi.fn(), stop: vi.fn(), state: {} }));
vi.mock("../lib/rpc", () => ({ rpc }));
vi.mock("../lib/tts", () => ({ speaker }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import type { VoiceUse } from "./VoicePage";
import { VoicePage } from "./VoicePage";

const catalog = [
  { id: "cartesia", name: "Cartesia", description: "", transcribe: false },
  { id: "elevenlabs", name: "ElevenLabs", description: "", transcribe: true },
  {
    id: "openai",
    name: "OpenAI",
    description: "",
    transcribe: true,
    live: {
      name: "ChatGPT",
      recommended: true,
      subscription: "openai-codex",
      voices: [
        { id: "cove", label: "Cove" },
        { id: "ember", label: "Ember" },
      ],
    },
  },
  {
    id: "gemini",
    name: "Google Gemini",
    description: "",
    transcribe: false,
    synthesize: false,
    live: { name: "Google Gemini", voices: [{ id: "fola", label: "Fola" }] },
  },
];

const onLive = (liveProvider?: string, liveVoiceId?: string) => ({
  liveProvider,
  liveVoiceId,
  liveConnections: { openai: "connected", gemini: "connected" },
});
const expired = {
  liveProvider: "openai",
  liveConnections: { openai: "reconnect", gemini: "connected" },
};
const key = (provider: string, voiceId = "") => ({ provider, voiceId });

async function show(
  use: VoiceUse | null,
  {
    keys = [] as object[],
    status = {} as {
      provider?: string;
      voiceId?: string;
      liveProvider?: string;
      liveConnections?: object;
    },
  } = {},
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rpc.voice.catalog.mockResolvedValue(catalog);
  rpc.voice.credentials.mockResolvedValue(keys);
  rpc.voice.status.mockResolvedValue(status);
  rpc.voice.voices.mockImplementation(async ({ provider }: { provider: string }) => [
    { id: `${provider}-1`, label: "Ada", description: "Calm" },
    { id: `${provider}-2`, label: "Ben", description: "Warm" },
  ]);
  const onOpenConnection = vi.fn();
  const onBusyChange = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const store = createSaveStore();
  const open = (next: VoiceUse | null) =>
    act(async () =>
      root.render(
        <SaveStoreProvider store={store}>
          <VoicePage
            use={next}
            onOpenUse={() => {}}
            onOpenConnection={onOpenConnection}
            onBusyChange={onBusyChange}
          />
        </SaveStoreProvider>,
      ),
    );
  await open(use);
  const row = (name: string) =>
    [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith(name),
    )!;
  const chosen = () =>
    [...container.querySelectorAll('[aria-pressed="true"]')].map((button) => button.textContent);
  const pick = (voiceId: string) =>
    act(async () => {
      const select = container.querySelector("select")!;
      select.value = voiceId;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  return { container, open, pick, row, chosen, onOpenConnection, onBusyChange };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("names the service in effect for each use, and says when it only reads aloud", async () => {
  const status = { provider: "cartesia", liveProvider: "openai" };
  const { row } = await show(null, { status });
  expect(row("Voice mode").textContent).toBe("Voice modeChatGPT");
  expect(row("Dictation").textContent).toBe("Dictation and read aloudRead aloud onlyCartesia");
});

it("asks to choose a service for each use that has none", async () => {
  const { row } = await show(null);
  expect(row("Voice mode").textContent).toBe("Voice modeChoose");
  expect(row("Dictation").textContent).toBe("Dictation and read aloudChoose");
});

it("lists only live services, says how each connects, and opens the connection it needs", async () => {
  const { container, row, chosen, onOpenConnection } = await show("voice-live", {
    keys: [key("openai")],
  });
  expect(row("ChatGPT").textContent).toBe("ChatGPTSubscriptionRecommended");
  expect(row("Google Gemini").textContent).toBe("Google GeminiAPI key");
  expect(container.querySelectorAll("button")).toHaveLength(2);
  expect(chosen()).toEqual([]);

  await act(async () => row("ChatGPT").click());
  expect(onOpenConnection).toHaveBeenLastCalledWith({
    key: "model:openai-codex",
    title: "ChatGPT",
  });
  await act(async () => row("Google Gemini").click());
  expect(onOpenConnection).toHaveBeenLastCalledWith({
    key: "voice:gemini",
    title: "Google Gemini",
  });
  expect(rpc.voice.setLive).not.toHaveBeenCalled();
});

it("sends a sign-in that no longer works to its connection, and never shows it as chosen", async () => {
  const { container, row, chosen, onOpenConnection } = await show("voice-live", {
    status: expired,
  });
  expect(row("ChatGPT").textContent).toBe("ChatGPTReconnect");
  expect(chosen()).toEqual([]);
  expect(container.querySelector('[aria-label="Manage ChatGPT"]')).toBeNull();
  expect(container.querySelector("select")).toBeNull();
  await act(async () => row("ChatGPT").click());
  expect(onOpenConnection).toHaveBeenCalledWith({ key: "model:openai-codex", title: "ChatGPT" });
  expect(rpc.voice.setLive).not.toHaveBeenCalled();
});

it("says that the service in effect needs reconnecting", async () => {
  const { row } = await show(null, { status: expired });
  expect(row("Voice mode").textContent).toBe("Voice modeChatGPTReconnect");
});

it("recommends a service only until one is in effect", async () => {
  const { row } = await show("voice-live", {
    status: { liveProvider: "gemini", liveConnections: { gemini: "connected" } },
  });
  expect(row("ChatGPT").textContent).toBe("ChatGPTSubscription");
});

it("saves a connected service as soon as it is chosen", async () => {
  const { row, chosen, onOpenConnection } = await show("voice-live", {
    status: onLive("openai"),
  });
  expect(chosen()).toEqual(["ChatGPT"]);
  rpc.voice.setLive.mockResolvedValue(onLive("gemini"));
  await act(async () => row("Google Gemini").click());
  expect(rpc.voice.setLive).toHaveBeenCalledWith({ provider: "gemini" });
  expect(chosen()).toEqual(["Google Gemini"]);
  expect(onOpenConnection).not.toHaveBeenCalled();
});

it("offers the voices of the service in effect, and no row for a service with only one", async () => {
  const { container, row } = await show("voice-live", { status: onLive("openai", "cove") });
  const select = container.querySelector("select")!;
  expect(select.value).toBe("cove");
  rpc.voice.setLive.mockResolvedValueOnce(onLive("openai", "ember"));
  await act(async () => {
    select.value = "ember";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(rpc.voice.setLive).toHaveBeenCalledWith({ provider: "openai", voiceId: "ember" });
  expect(select.value).toBe("ember");

  rpc.voice.setLive.mockResolvedValueOnce(onLive("gemini", "fola"));
  await act(async () => row("Google Gemini").click());
  expect(container.querySelector("select")).toBeNull();
});

it("keeps the last voice picked while the first is still saving", async () => {
  const { container, pick, onBusyChange } = await show("voice-live", {
    status: onLive("openai", "cove"),
  });
  const select = container.querySelector("select")!;
  let answer = (_: object) => {};
  rpc.voice.setLive.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  let finish = (_: object) => {};
  rpc.voice.setLive.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));

  await pick("ember");
  expect.soft(select.value).toBe("ember");
  await pick("cove");
  expect(select.value).toBe("cove");
  expect(rpc.voice.setLive).toHaveBeenCalledTimes(1);
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  await act(async () => answer(onLive("openai", "ember")));
  expect(rpc.voice.setLive).toHaveBeenLastCalledWith({ provider: "openai", voiceId: "cove" });
  expect(onBusyChange.mock.calls).toEqual([[true]]);
  await act(async () => finish(onLive("openai", "cove")));
  expect(select.value).toBe("cove");
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it("only shows a refusal for the last voice picked", async () => {
  const status = onLive("openai", "cove");
  const { container, pick, onBusyChange } = await show("voice-live", { status });
  let refuse = (_: Error) => {};
  let refresh = (_: object) => {};
  rpc.voice.setLive.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  rpc.voice.status.mockReturnValueOnce(new Promise((resolve) => (refresh = resolve)));
  rpc.voice.setLive.mockRejectedValueOnce(
    new ORPCError("BAD_REQUEST", { message: "Last refusal" }),
  );

  await pick("ember");
  await pick("cove");
  await act(async () => refuse(new Error()));
  expect.soft(container.querySelector('[role="alert"]')).toBeNull();
  await act(async () => refresh(status));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Last refusal");
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it("keeps a choice made while the page was still reading the one before", async () => {
  const before = onLive("openai");
  const { open, row, chosen } = await show(null, { status: before });
  let answer = (_: object) => {};
  rpc.voice.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await open("voice-live");
  rpc.voice.setLive.mockResolvedValue(onLive("gemini"));
  await act(async () => row("Google Gemini").click());
  await act(async () => answer(before));
  expect(chosen()).toEqual(["Google Gemini"]);
});

it("saves one choice at a time, and is busy until the server answers", async () => {
  const { row, chosen, onBusyChange } = await show("voice-live", { status: onLive() });
  let answer = (_: object) => {};
  rpc.voice.setLive.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await act(async () => row("Google Gemini").click());
  await act(async () => row("ChatGPT").click());
  expect(rpc.voice.setLive).toHaveBeenCalledTimes(1);
  expect(onBusyChange.mock.calls).toEqual([[true]]);
  await act(async () => answer(onLive("gemini")));
  expect(chosen()).toEqual(["Google Gemini"]);
  expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
});

it("says why the server refused a choice, and shows what is still connected", async () => {
  const { container, row, chosen } = await show("voice-live", {
    status: onLive("openai"),
  });
  rpc.voice.setLive.mockRejectedValue(
    new ORPCError("BAD_REQUEST", { message: "Connect a voice provider first." }),
  );
  rpc.voice.status.mockResolvedValue({
    liveProvider: "openai",
    liveConnections: { openai: "connected" },
  });
  await act(async () => row("Google Gemini").click());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Connect a voice provider first.",
  );
  expect(chosen()).toEqual(["ChatGPT"]);
  expect(row("Google Gemini").textContent).toBe("Google GeminiAPI key");
});

it("lists only the services that read aloud, and opens the connection one needs", async () => {
  const { container, row, chosen, onOpenConnection } = await show("voice-speech", {
    keys: [key("gemini")],
  });
  expect([...container.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    "CartesiaRead aloud only",
    "ElevenLabs",
    "OpenAI",
  ]);
  expect(chosen()).toEqual([]);
  expect(container.querySelector("select")).toBeNull();
  await act(async () => row("ElevenLabs").click());
  expect(onOpenConnection).toHaveBeenCalledWith({ key: "voice:elevenlabs", title: "ElevenLabs" });
});

it("saves a service for dictation and reading with its last voice, else its first", async () => {
  const { container, row, chosen } = await show("voice-speech", {
    keys: [key("openai", "openai-1"), key("cartesia"), key("elevenlabs", "elevenlabs-2")],
    status: { provider: "openai", voiceId: "openai-1" },
  });
  rpc.voice.setVoice.mockImplementation(async (saved) => saved);
  await act(async () => row("ElevenLabs").click());
  expect(chosen()).toEqual(["ElevenLabs"]);
  const select = container.querySelector("select")!;
  expect(select.value).toBe("elevenlabs-2");
  await act(async () => row("Cartesia").click());
  expect(rpc.voice.setVoice).toHaveBeenLastCalledWith({
    provider: "cartesia",
    voiceId: "cartesia-1",
  });
});

it("never shows one service's voices under another, however late they arrive", async () => {
  const pending: ((voices: object[]) => void)[] = [];
  const later = () => new Promise((resolve) => pending.push(resolve));
  const { container, row } = await show("voice-speech", {
    keys: [key("openai", "openai-1"), key("elevenlabs", "elevenlabs-1")],
    status: { provider: "openai", voiceId: "openai-1" },
  });
  rpc.voice.setVoice.mockImplementation(async (saved) => saved);
  rpc.voice.voices.mockImplementation(later);
  expect(container.querySelector("select")).not.toBeNull();
  await act(async () => row("ElevenLabs").click());
  expect(container.querySelector("select")).toBeNull();

  await act(async () => row("OpenAI").click());
  const [elevenlabs, openai] = pending;
  await act(async () => openai!([{ id: "openai-1", label: "Ada" }]));
  await act(async () => elevenlabs!([{ id: "elevenlabs-1", label: "Late" }]));
  expect(container.querySelector("select")!.textContent).toBe("Ada");
});

it("comes back to a service with the voice just picked for it", async () => {
  const { container, row } = await show("voice-speech", {
    keys: [key("openai", "openai-1"), key("elevenlabs", "elevenlabs-1")],
    status: { provider: "openai", voiceId: "openai-1" },
  });
  rpc.voice.setVoice.mockImplementation(async (saved) => saved);
  const select = container.querySelector("select")!;
  await act(async () => {
    select.value = "openai-2";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => row("ElevenLabs").click());
  await act(async () => row("OpenAI").click());
  expect(rpc.voice.setVoice).toHaveBeenLastCalledWith({
    provider: "openai",
    voiceId: "openai-2",
  });
});

it("plays one sample without locking Settings, and stops only its own on leaving", async () => {
  const { open, row, onBusyChange } = await show("voice-speech", {
    keys: [key("openai", "openai-1")],
    status: { provider: "openai", voiceId: "openai-1" },
  });
  let finish = () => {};
  speaker.speak.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
  await act(async () => row("Hear a sample").click());
  await act(async () => row("Playing").click());
  expect(speaker.speak).toHaveBeenCalledTimes(1);
  expect(onBusyChange).not.toHaveBeenCalled();
  await open(null);
  expect(speaker.stop).toHaveBeenCalledTimes(1);

  await open("voice-speech");
  await act(async () => row("Hear a sample").click());
  await act(async () => finish());
  await open(null);
  expect(speaker.stop).toHaveBeenCalledTimes(1);
});

it("opens the connection of a connected service without choosing it", async () => {
  const { container, onOpenConnection } = await show("voice-speech", {
    keys: [key("cartesia", "cartesia-1")],
  });
  await act(async () =>
    container.querySelector<HTMLElement>('[aria-label="Manage Cartesia"]')!.click(),
  );
  expect(onOpenConnection).toHaveBeenCalledWith({ key: "voice:cartesia", title: "Cartesia" });
  expect(rpc.voice.setVoice).not.toHaveBeenCalled();
});

it("saves nothing for a service without a voice, and says so", async () => {
  const { container, row, chosen } = await show("voice-speech", {
    keys: [key("openai", "openai-1"), key("cartesia")],
    status: { provider: "openai", voiceId: "openai-1" },
  });
  rpc.voice.voices.mockResolvedValue([]);
  await act(async () => row("Cartesia").click());
  expect(rpc.voice.setVoice).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Could not save");
  expect(chosen()).toEqual(["OpenAI"]);
});

it("shows no voice as picked when the saved one no longer exists", async () => {
  const { container } = await show("voice-speech", {
    keys: [key("openai", "removed")],
    status: { provider: "openai", voiceId: "removed" },
  });
  const select = container.querySelector("select")!;
  expect(select.selectedOptions[0]?.textContent).toBe("");
  rpc.voice.setVoice.mockImplementation(async (saved) => saved);
  await act(async () => {
    select.value = "openai-1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(select.selectedOptions[0]?.textContent).toBe("Ada · Calm");
});

it("says why a sample could not play, and offers it again", async () => {
  const { container, row } = await show("voice-speech", {
    keys: [key("openai", "openai-1")],
    status: { provider: "openai", voiceId: "openai-1" },
  });
  speaker.speak.mockResolvedValue(undefined);
  speaker.state = { error: "That key was rejected." };
  await act(async () => row("Hear a sample").click());
  speaker.state = {};
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("That key was rejected.");
  expect(row("Hear a sample")).toBeDefined();
});
