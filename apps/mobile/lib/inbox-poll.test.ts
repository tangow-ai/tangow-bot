import type { AppStateStatus } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startInboxPoll } from "./inbox-poll";

function fakeAppState(initial: AppStateStatus) {
  let listener: ((state: AppStateStatus) => void) | undefined;
  const appState = {
    currentState: initial,
    addEventListener: (_type: "change", next: (state: AppStateStatus) => void) => {
      listener = next;
      return { remove: () => (listener = undefined) };
    },
  };
  const become = (state: AppStateStatus) => {
    appState.currentState = state;
    listener?.(state);
  };
  return { appState, become };
}

describe("startInboxPoll", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reloads at once when the app comes back, not at the next tick", async () => {
    const load = vi.fn(async () => undefined);
    const { appState, become } = fakeAppState("active");
    const stop = startInboxPoll(load, appState, 5_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);

    become("background");
    await vi.advanceTimersByTimeAsync(7_000);
    expect(load).toHaveBeenCalledTimes(1);

    become("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);

    // One loop, not two: the next reload is a full interval after the wake.
    await vi.advanceTimersByTimeAsync(4_999);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(3);

    stop();
    become("background");
    become("active");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(load).toHaveBeenCalledTimes(3);
  });
});
