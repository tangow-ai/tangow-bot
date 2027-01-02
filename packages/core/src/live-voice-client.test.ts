import type { LiveVoiceStreamEvent } from "@tangow/contracts";
import { expect, it, vi } from "vitest";
import { followLiveVoice } from "./live-voice-client.js";

it("hands over what the voice is saying", async () => {
  const saying = vi.fn();
  const events: LiveVoiceStreamEvent[] = [
    { type: "saying", text: "Three items", repeats: true },
    { type: "saying", text: "" },
  ];
  await followLiveVoice({
    events: (async function* () {
      yield* events;
    })(),
    connected: () => true,
    heartbeat: vi.fn(),
    heard: vi.fn(),
    working: vi.fn(),
    saying,
    answer: vi.fn(),
    end: vi.fn(),
  });
  expect(saying.mock.calls).toEqual([
    ["Three items", true],
    ["", false],
  ]);
});

it("tells why the voice ended even if the server's stream never closes", async () => {
  const ended: LiveVoiceStreamEvent = { type: "ended", reason: "idle" };
  const closed = vi.fn(() => new Promise<never>(() => {}));
  const end = vi.fn();
  void followLiveVoice({
    events: {
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: ended }),
        return: closed,
      }),
    },
    connected: () => true,
    heartbeat: vi.fn(),
    heard: vi.fn(),
    working: vi.fn(),
    answer: vi.fn(),
    end,
  });
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  expect(end).toHaveBeenCalledExactlyOnceWith("idle");
});
