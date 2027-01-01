// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/core/macro", () => ({ plural: () => "" }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

import { ThreadHeader } from "./thread-header";
import { VoiceControls } from "./voice-pill";

const voice = {
  bot: undefined,
  detached: false,
  waiting: false,
  resume: vi.fn(),
  phase: "on" as const,
  microphone: "held" as const,
  toggleMicrophone: vi.fn(),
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
