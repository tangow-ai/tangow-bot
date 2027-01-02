// @vitest-environment jsdom
import type { SpaceBot } from "@tangow/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/core/macro", () => ({ plural: () => "" }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

import { ThreadHeader } from "./thread-header";
import type { LiveVoice } from "./use-voice";
import { DetachedVoicePill, VoiceControls } from "./voice-pill";

const voice = {
  bot: undefined,
  reports: new Set<string>(),
  detached: false,
  waiting: false,
  failure: undefined,
  resume: vi.fn(),
  phase: "on" as const,
  resumed: false,
  unexplained: false,
  microphone: "held" as const,
  toggleMicrophone: vi.fn(),
  silent: false,
  toggleSilent: vi.fn(),
  writes: undefined,
  reads: undefined,
  speaking: false,
  thinking: false,
  levels: () => [],
  end: vi.fn(),
};
let container: HTMLElement;
let root: Root;

const render = (content: ReactNode) => act(async () => root.render(content));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps a held microphone in reach, disabled", async () => {
  await render(<VoiceControls voice={voice} />);
  const button = container.querySelector<HTMLButtonElement>('[aria-label="Mute microphone"]')!;
  act(() => button.focus());
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(button.hasAttribute("data-disabled")).toBe(true);
  act(() => button.click());
  expect(voice.toggleMicrophone).not.toHaveBeenCalled();
});

it("draws a still arch once the person asks for less movement while the bot speaks", async () => {
  let reduced = false;
  const changed = new Set<() => void>();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return reduced;
    },
    addEventListener: (_: string, listener: () => void) => changed.add(listener),
    removeEventListener: (_: string, listener: () => void) => changed.delete(listener),
  }));
  await render(<VoiceControls voice={{ ...voice, speaking: true }} />);
  reduced = true;
  await act(async () => {
    for (const listener of changed) listener();
  });
  const bars = [...container.querySelectorAll<HTMLElement>('[data-testid="voice-bars"] > span')];
  const heights = bars.map((bar) => Number.parseFloat(bar.style.height));
  expect(heights[2]).toBeGreaterThan(heights[0]!);
});

it("stays closed, its cross out of a held key's reach, until a first voice is on", async () => {
  const mute = () => container.querySelector('[aria-label="Mute microphone"]');
  await render(<VoiceControls voice={{ ...voice, phase: "opening" }} />);
  expect(container.querySelector('[aria-label="End voice"]')).not.toBeNull();
  expect(mute()).toBeNull();
  expect(document.activeElement).toBe(document.body);
  await render(<VoiceControls voice={voice} />);
  expect(document.activeElement).toBe(mute());
  const held = new KeyboardEvent("keydown", {
    key: "Enter",
    repeat: true,
    bubbles: true,
    cancelable: true,
  });
  expect(mute()!.dispatchEvent(held), "a held key never mutes").toBe(false);

  await render(<VoiceControls voice={{ ...voice, phase: "opening", resumed: true }} />);
  expect(mute()).not.toBeNull();
});

it("holds a lost focus while a first voice opens, until the microphone or the end takes it", async () => {
  const pill = (phase: LiveVoice["phase"] | null) =>
    render(
      <div className="rk-voice-pill">
        {phase ? <VoiceControls voice={{ ...voice, phase }} /> : null}
      </div>,
    );
  await pill("opening");
  expect(document.activeElement).toBe(container.querySelector(".rk-voice-pill"));
  await pill("on");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Mute microphone");

  await pill(null);
  await pill("opening");
  await pill(null);
  expect(document.activeElement).toBe(document.body);
});

it("gives Resume the focus only when the pill had it before the pause", async () => {
  const resume = () =>
    [...container.querySelectorAll("button")].find((button) => button.textContent === "Resume");
  await render(
    <div className="rk-voice-pill">
      <VoiceControls voice={voice} />
    </div>,
  );
  act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  await render(
    <div className="rk-voice-pill">
      <VoiceControls voice={{ ...voice, phase: "paused" }} />
    </div>,
  );
  expect(document.activeElement).toBe(document.body);

  await render(
    <div className="rk-voice-pill">
      <VoiceControls voice={voice} />
    </div>,
  );
  act(() => container.querySelector<HTMLElement>('[aria-label="Mute microphone"]')!.focus());
  await render(
    <div className="rk-voice-pill">
      <VoiceControls voice={{ ...voice, phase: "paused" }} />
    </div>,
  );
  expect(document.activeElement).toBe(resume());
});

describe("away from a voice that could not resume", () => {
  const onReturn = vi.fn();
  const onReconnect = vi.fn();
  const bot = {
    id: "A",
    name: "Dan",
    avatarCharacter: null,
    status: "idle",
  } as unknown as SpaceBot;
  const pill = (change: Partial<LiveVoice>) =>
    render(
      <DetachedVoicePill
        voice={{ ...voice, bot, detached: true, ...change }}
        onReturn={onReturn}
        onReconnect={onReconnect}
        beside={null}
        dialog={undefined}
        pillRef={null}
      />,
    );
  const offered = () =>
    [...container.querySelectorAll<HTMLButtonElement>('[data-slot="button"]')].filter(
      (button) => button.textContent && !button.disabled,
    );

  it("ignores a pointer, not a key, while its card opens, and announces the whole text once", async () => {
    vi.useFakeTimers();
    try {
      voice.toggleMicrophone.mockClear();
      const press = (detail: number) =>
        act(() => {
          const mute = container.querySelector('[aria-label="Mute microphone"]')!;
          mute.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
        });
      const announced = () => container.querySelector('[role="status"]')?.textContent;
      await pill({ microphone: "open" });
      await pill({ microphone: "open", reads: "Yes," });
      press(1);
      expect(voice.toggleMicrophone).not.toHaveBeenCalled();
      press(0);
      expect(voice.toggleMicrophone).toHaveBeenCalledOnce();
      await act(async () => vi.advanceTimersByTime(600));
      press(1);
      expect(voice.toggleMicrophone).toHaveBeenCalledTimes(2);

      await pill({ microphone: "open", reads: "Yes, last night." });
      await act(async () => vi.advanceTimersByTime(600));
      expect(announced()).toBe("");
      await act(async () => vi.advanceTimersByTime(600));
      expect(announced()).toBe("Yes, last night.");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["refused", "Reconnect", onReconnect],
    ["quota", "See why", onReturn],
    ["blocked", "See why", onReturn],
    ["noMicrophone", "See why", onReturn],
    ["unavailable", "Try again", voice.resume],
  ] as const)("offers one thing to do when it is %s", async (failure, label, action) => {
    for (const other of [onReturn, onReconnect, voice.resume]) other.mockClear();
    await pill({ phase: "paused", failure });
    expect(offered().map((button) => button.textContent)).toEqual([label]);
    act(() => offered()[0]!.click());
    for (const each of [onReturn, onReconnect, voice.resume])
      expect(each).toHaveBeenCalledTimes(each === action ? 1 : 0);
  });

  it("gives the link only a focus the pill had, then back to Resume once dismissed", async () => {
    await pill({});
    act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    await pill({ phase: "paused", failure: "refused" });
    expect(document.activeElement).toBe(document.body);
    await pill({});
    act(() => container.querySelector<HTMLElement>('[aria-label="Mute microphone"]')!.focus());
    await pill({ phase: "paused", failure: "refused" });
    expect(document.activeElement?.textContent).toBe("Reconnect");
    await pill({ phase: "paused" });
    expect(document.activeElement?.textContent).toBe("Resume");
  });
});

it("ends a paused voice, but does not resume it, while a skill is taught", async () => {
  await render(
    <MemoryRouter>
      <ThreadHeader
        inGroup={false}
        active={undefined}
        activeGroup={undefined}
        activeSnapshot={null}
        panel={null}
        setPanel={vi.fn()}
        onOpenBotPage={vi.fn()}
        refreshThread={vi.fn()}
        liveVoice={{ ...voice, phase: "paused" }}
        disabled
      />
    </MemoryRouter>,
  );
  const pill = container.querySelector('[data-testid="voice-pill"]')!;
  const [resume, end] = [...pill.querySelectorAll<HTMLButtonElement>('[data-slot="button"]')];
  expect(resume?.textContent).toBe("Resume");
  expect(resume?.disabled).toBe(true);
  expect(end?.disabled).toBe(false);
});
