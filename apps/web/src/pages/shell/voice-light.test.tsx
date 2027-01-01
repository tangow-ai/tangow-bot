// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VoiceLight } from "./voice-light";

type Running = { target: Element; onfinish?: () => void };
let running: Running[];
let root: Root;
const light = () => document.querySelector<HTMLElement>("[data-testid=voice-light]");
const show = (phase: ComponentProps<typeof VoiceLight>["phase"]) =>
  act(async () => root.render(<VoiceLight phase={phase} character="scout" />));
const finish = () =>
  act(async () => {
    for (const animation of running) animation.onfinish?.();
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  running = [];
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = function () {
    const animation: Running = { target: this };
    running.push(animation);
    return Object.assign(animation, {
      cancel: () => running.splice(running.indexOf(animation), 1),
    }) as unknown as Animation;
  };
  document.body.innerHTML = '<div id="root"></div><div class="rk-voice-pill"></div>';
  root = createRoot(document.getElementById("root")!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(Element.prototype, "animate");
  Reflect.deleteProperty(Element.prototype, "getAnimations");
  vi.unstubAllGlobals();
});

it("lights only an opening it saw, in the bot's clay", async () => {
  await show(null);
  await show("on");
  await show("paused");
  expect(light()).toBeNull();
  await show("opening");
  expect(light()!.style.getPropertyValue("--voice-light")).toBe("var(--voice-light-ball)");
});

it("fills the pill once the voice is on, and nothing else", async () => {
  const pill = document.querySelector(".rk-voice-pill");
  const filling = () => running.some(({ target }) => target === pill);
  for (const end of ["paused", null] as const) {
    await show("opening");
    await show(end);
    expect(filling()).toBe(false);
    await finish();
    expect(light()).toBeNull();
  }
  await show("opening");
  await show("on");
  expect(filling()).toBe(true);
  await show(null);
  expect(filling(), "left during the arrival").toBe(false);
  await finish();
  expect(light()).toBeNull();
});
