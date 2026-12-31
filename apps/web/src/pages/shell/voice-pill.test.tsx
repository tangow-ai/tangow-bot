// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));

import { VoiceControls } from "./voice-pill";

it("keeps a held microphone in reach, disabled", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const voice = {
    phase: "on" as const,
    microphone: "held" as const,
    toggleMicrophone: vi.fn(),
    levels: () => [],
    end: vi.fn(),
  };
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<VoiceControls voice={voice} />));
  const button = container.querySelector<HTMLButtonElement>('[aria-label="Mute microphone"]')!;
  act(() => button.focus());
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(button.hasAttribute("data-disabled")).toBe(true);
  act(() => button.click());
  expect(voice.toggleMicrophone).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
