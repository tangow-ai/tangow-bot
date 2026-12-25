import type { ProductEvent } from "@tangow/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followThread } from "./follow-thread";

const event = (seq: number) => ({ seq, type: "run.completed" }) as ProductEvent;

/** A thread on a server that can be cut off: subscribing replays what it holds past the cursor. */
function thread(lastSeq: number) {
  const abort = new AbortController();
  const server = { lastSeq, reachable: true };
  let drop: (() => void) | undefined;
  let push: ((event: ProductEvent) => void) | undefined;
  const answer = async () => {
    if (!server.reachable) throw new Error("Couldn't reach the server.");
    return { cursor: server.lastSeq };
  };
  const calls = {
    readAgain: vi.fn(answer),
    subscribe: vi.fn(async (cursor: number, onEvent: (event: ProductEvent) => void) => {
      await answer();
      for (let seq = cursor + 1; seq <= server.lastSeq; seq += 1) onEvent(event(seq));
      push = onEvent;
      await new Promise<void>((resolve) => {
        drop = resolve;
      });
    }),
    onEvent: vi.fn(),
    onCaughtUp: vi.fn(),
  };
  return {
    calls,
    follow: (loaded: { cursor?: number } | null) =>
      followThread({ signal: abort.signal, loaded, ...calls }),
    cut: () => {
      server.reachable = false;
      drop?.();
    },
    restore: (missed: number) => {
      server.lastSeq += missed;
      server.reachable = true;
    },
    say: () => push?.(event(++server.lastSeq)),
    seen: () => calls.onEvent.mock.calls.map(([item, missed]) => [item.seq, missed]),
  };
}

describe("following a thread", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("catches up once after a drop, however many events it missed", async () => {
    const { calls, follow, cut, restore, say, seen } = thread(10);
    void follow({ cursor: 10 });
    await vi.advanceTimersByTimeAsync(0);
    cut();
    restore(3);
    await vi.advanceTimersByTimeAsync(250);

    expect(calls.readAgain).toHaveBeenCalledTimes(1);
    expect(calls.onCaughtUp).toHaveBeenCalledTimes(1);
    say();
    expect(seen()).toEqual([
      [11, true],
      [12, true],
      [13, true],
      [14, false],
    ]);
  });

  it("treats an event as new when it came after the catch-up read", async () => {
    const { calls, follow, cut, restore, seen } = thread(10);
    void follow({ cursor: 10 });
    await vi.advanceTimersByTimeAsync(0);
    cut();
    restore(2);
    calls.readAgain.mockResolvedValueOnce({ cursor: 11 });
    await vi.advanceTimersByTimeAsync(250);
    expect(seen()).toEqual([
      [11, true],
      [12, false],
    ]);
  });

  it("has nothing to catch up on when the drop missed nothing", async () => {
    const { calls, follow, cut, restore } = thread(10);
    void follow({ cursor: 10 });
    await vi.advanceTimersByTimeAsync(0);
    cut();
    restore(0);
    await vi.advanceTimersByTimeAsync(250);
    expect(calls.subscribe).toHaveBeenCalledTimes(2);
    expect(calls.onCaughtUp).not.toHaveBeenCalled();
  });

  it("catches up once on what the stream never brings, however often it drops", async () => {
    const { calls, follow, restore } = thread(10);
    calls.subscribe.mockRejectedValue(new Error("Couldn't reach the server."));
    void follow({ cursor: 10 });
    restore(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls.readAgain.mock.calls.length).toBeGreaterThan(2);
    expect(calls.onCaughtUp).toHaveBeenCalledTimes(1);
  });

  it("does not replay the whole thread when its first load failed", async () => {
    const { calls, follow, cut, restore, seen } = thread(8_000);
    cut();
    void follow(null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls.subscribe).not.toHaveBeenCalled();

    restore(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls.subscribe.mock.calls.map(([cursor]) => cursor)).toEqual([8_000]);
    expect(seen()).toEqual([]);
    // What the caller loads around the thread failed with it.
    expect(calls.onCaughtUp).toHaveBeenCalledTimes(1);
  });
});
