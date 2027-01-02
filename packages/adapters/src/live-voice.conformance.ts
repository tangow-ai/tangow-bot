import { setImmediate } from "node:timers/promises";
import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import { describe, expect, it, vi } from "vitest";

type Open = (signal: AbortSignal) => Promise<{
  session: LiveVoiceSession;
  push: (event: LiveVoiceEvent) => void;
  answers: [string, string][];
  disconnected: () => Promise<void>;
}>;

const speech = { type: "speech" } as const;
const request = { type: "request", id: "a", turnId: "turn-1", text: "Check my list" } as const;
const ended = { type: "ended", reason: "finished" } as const;

export function liveVoiceConformance(name: string, open: Open, { turnFirst = false } = {}) {
  const order = turnFirst ? "after" : "before";
  const turn = {
    type: "turn",
    role: "person",
    turnId: "turn-1",
    text: turnFirst ? request.text : "Check my list.",
  } as const;
  const heard = turnFirst ? [speech, turn, request] : [speech, request];

  describe(name, () => {
    it(`delivers a request ${order} the final transcript and accepts answers while waiting`, async () => {
      const { session, push, answers, disconnected } = await open(new AbortController().signal);
      const events = session.events[Symbol.asyncIterator]();
      for (const event of heard) push(event);
      for (const event of heard) expect((await events.next()).value).toEqual(event);
      await session.answer("a", "See the screen");
      await vi.waitFor(() => expect(answers).toEqual([["a", "See the screen"]]));

      if (!turnFirst) {
        push(turn);
        expect((await events.next()).value).toEqual(turn);
      }
      const waiting = events.next();
      await setImmediate();
      await session.answer("a", "Three items");
      const both = [
        ["a", "See the screen"],
        ["a", "Three items"],
      ];
      await vi.waitFor(() => expect(answers).toEqual(both));
      const saying = { type: "saying", text: "Three." } as const;
      const reply = { type: "turn", role: "voice", text: "Three." } as const;
      push(saying);
      expect((await waiting).value).toEqual(saying);
      push(reply);
      expect((await events.next()).value).toEqual(reply);
      await session.close();
      await disconnected();
      expect(answers).toEqual(both);
    });

    it.each(["close", "abort"])("finishes reads and ignores late answers on %s", async (action) => {
      const controller = new AbortController();
      const { session, answers, disconnected } = await open(controller.signal);
      const events = session.events[Symbol.asyncIterator]();
      const waiting = events.next();
      expect(await Promise.race([waiting, setImmediate("pending")])).toBe("pending");
      if (action === "close") await session.close();
      else controller.abort();
      expect((await waiting).done).toBe(true);
      await session.answer("a", "Too late");
      await disconnected();
      expect(answers).toEqual([]);
    });

    it("ends the stream after ended and ignores late answers", async () => {
      const { session, push, answers, disconnected } = await open(new AbortController().signal);
      const events = session.events[Symbol.asyncIterator]();
      for (const event of heard) push(event);
      for (const _ of heard) await events.next();
      push(ended);
      expect((await events.next()).value).toEqual(ended);
      expect((await events.next()).done).toBe(true);
      await session.answer("a", "Too late");
      await disconnected();
      expect(answers).toEqual([]);
    });
  });
}
