import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WarmWindow } from "./warm-window.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function closedWindow() {
  const voice = { on: false };
  const destroy = vi.fn();
  const warm = new WarmWindow(1_000, () => voice.on);
  warm.closed(destroy);
  return { voice, destroy, warm };
}

it("destroys a closed window after the delay, unless it is reopened first", () => {
  const { destroy } = closedWindow();
  const reopened = closedWindow();
  reopened.warm.reopened();
  reopened.warm.released();
  vi.advanceTimersByTime(1_000);
  expect(destroy).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(10_000);
  expect(reopened.destroy).not.toHaveBeenCalled();
});

it.each([500, 5_000])("counts the whole delay from the end of a voice of %i ms", (length) => {
  const { voice, destroy, warm } = closedWindow();
  voice.on = true;
  vi.advanceTimersByTime(length);
  voice.on = false;
  warm.released();
  vi.advanceTimersByTime(999);
  expect(destroy).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(destroy).toHaveBeenCalledOnce();
});
