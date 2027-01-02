// @vitest-environment jsdom
import type { SpaceBot, TangowDesktop } from "@tangow/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/core/macro", () => ({ plural: () => "" }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

import { FloatingVoicePill } from "./floating-voice-pill";
import type { LiveVoice } from "./use-voice";

const bot = { id: "b1", name: "Ana", avatarCharacter: "scout" } as SpaceBot;
const on = {
  bot,
  phase: "on",
  waiting: false,
  microphone: "open",
  toggleMicrophone: vi.fn(),
  speaking: false,
  thinking: false,
  levels: () => [],
  end: vi.fn(),
} as unknown as LiveVoice;
let tellShown: (shown: boolean) => void;
const desktop = {
  name: vi.fn(async () => "one-use"),
  resize: vi.fn(async () => {}),
  openApp: vi.fn(async () => {}),
  onShown: (listener) => {
    tellShown = listener;
    return () => {};
  },
} satisfies TangowDesktop["voicePill"];
const onReturn = vi.fn();
let root: Root;
let frame: HTMLIFrameElement;
let close: ReturnType<typeof vi.fn>;
let open: ReturnType<typeof vi.fn>;

function Page({ voice }: { voice: LiveVoice | null }) {
  const [afloat, setAfloat] = useState<Window | null>(null);
  return (
    <FloatingVoicePill voice={voice} afloat={afloat} onAfloat={setAfloat} onReturn={onReturn} />
  );
}
const show = (voice: LiveVoice | null) => act(async () => root.render(<Page voice={voice} />));
const comeToFront = (shown: boolean) => act(async () => tellShown(shown));
const floating = () => frame.contentDocument!.querySelector(".rk-voice-pill");
const press = (name: string) =>
  act(async () => {
    const buttons = [...frame.contentDocument!.querySelectorAll("button")];
    buttons.find((button) => (button.ariaLabel ?? button.textContent) === name)!.click();
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  frame = document.body.appendChild(document.createElement("iframe"));
  close = vi.fn();
  Object.assign(frame.contentWindow!, {
    close,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  open = vi.fn(() => frame.contentWindow);
  vi.stubGlobal("open", open);
  vi.stubGlobal("tangowDesktop", { voicePill: desktop });
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  frame.remove();
  vi.unstubAllGlobals();
});

it("keeps its window from the moment a voice opens until it pauses, and draws only while it shows", async () => {
  await show(null);
  expect(desktop.name).not.toHaveBeenCalled();
  await show({ ...on, phase: "opening" });
  expect(open).toHaveBeenCalledExactlyOnceWith("about:blank", "one-use");
  expect(floating()).toBeNull();
  await comeToFront(true);
  expect(floating()).not.toBeNull();
  await comeToFront(false);
  expect(floating()).toBeNull();
  await comeToFront(true);
  await show(on);
  expect(close).not.toHaveBeenCalled();
  await show({ ...on, phase: "paused" });
  expect(close).toHaveBeenCalledOnce();
  expect(floating()).toBeNull();
  await show(on);
  expect(open).toHaveBeenCalledTimes(2);
  expect(floating()).toBeNull();
  await show(null);
  expect(close).toHaveBeenCalledTimes(2);
});

it("opens nothing for a voice that ended before the desktop answered", async () => {
  let answer = (_name: string) => {};
  desktop.name.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await show(on);
  await show(null);
  await act(async () => answer("late"));
  expect(open).not.toHaveBeenCalled();
});

it("leaves the voice alone when its window is refused, and outside the macOS app", async () => {
  open.mockReturnValueOnce(null);
  await show(on);
  await show(null);
  desktop.name.mockRejectedValueOnce(new Error("refused"));
  await show(on);
  await show(null);
  vi.stubGlobal("tangowDesktop", undefined);
  await show(on);
  expect(open).toHaveBeenCalledOnce();
  expect(on.end).not.toHaveBeenCalled();
});

it("leads back to the bot once Tangow is in front, mutes and ends", async () => {
  await show(on);
  await comeToFront(true);
  await press("Mute microphone");
  expect(on.toggleMicrophone).toHaveBeenCalledOnce();
  await press("End voice");
  expect(on.end).toHaveBeenCalledOnce();
  await press("Ana");
  expect(desktop.openApp).toHaveBeenCalledOnce();
  expect(onReturn).toHaveBeenCalledExactlyOnceWith(bot);
});
