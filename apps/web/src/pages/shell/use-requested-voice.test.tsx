// @vitest-environment jsdom
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceRequest } from "./use-requested-voice";
import { useRequestedVoice } from "./use-requested-voice";

const onStart = vi.fn();
const onDrop = vi.fn();
let root: Root;

function Probe({ request }: { request: VoiceRequest }) {
  useRequestedVoice({ request, botId: "A", canOpen: true, onStart, onDrop });
  return null;
}
const show = (connected: boolean) =>
  act(async () =>
    root.render(createElement(Probe, { request: { bot: { id: "A", name: "A" }, connected } })),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps the microphone closed until the person has connected, even when voice can open", async () => {
  await show(false);
  expect(onStart).not.toHaveBeenCalled();
  expect(onDrop).not.toHaveBeenCalled();
  await show(true);
  expect(onStart).toHaveBeenCalledOnce();
});
