import type { LiveVoiceEvent, LiveVoiceSession } from "@tangow/adapter-kit";
import { describe, expect, it } from "vitest";

type Replay = (events: LiveVoiceEvent[]) => Promise<{
  session: LiveVoiceSession;
  answers: [string, string][];
}>;

const speech = { type: "speech" } as const;
const ended = { type: "ended", reason: "finished" } as const;
const request = (id: string, text: string): LiveVoiceEvent => ({ type: "request", id, text });

async function collect(session: LiveVoiceSession) {
  const events = [];
  for await (const event of session.events) events.push(event);
  return events;
}

export function liveVoiceConformance(name: string, replay: Replay) {
  describe(name, () => {
    it("delivers a request before the final transcript and accepts two answers on it", async () => {
      const { session, answers } = await replay([
        speech,
        request("a", "Check my list"),
        { type: "turn", role: "person", text: "Check my list." },
        { type: "turn", role: "voice", text: "One moment." },
        ended,
      ]);
      const events = session.events[Symbol.asyncIterator]();
      expect((await events.next()).value).toEqual(speech);
      expect((await events.next()).value).toEqual(request("a", "Check my list"));
      await session.answer("a", "See the screen");
      expect(answers).toEqual([["a", "See the screen"]]);
      await session.answer("a", "Three items");
      expect(answers).toEqual([
        ["a", "See the screen"],
        ["a", "Three items"],
      ]);
      expect((await events.next()).value).toEqual({
        type: "turn",
        role: "person",
        text: "Check my list.",
      });
      expect((await events.next()).value).toEqual({
        type: "turn",
        role: "voice",
        text: "One moment.",
      });
      expect((await events.next()).value).toEqual(ended);
      expect((await events.next()).done).toBe(true);
    });

    it("keeps only new words across cumulative requests and preserves a changed beginning", async () => {
      const { session } = await replay([
        speech,
        request("a", "Café, please."),
        request("b", "CAFÉ ple ase!"),
        speech,
        request("c", "Café please, and Tea!"),
        request("d", "Café please and tea, for two."),
        request("e", "Actually just water."),
        ended,
      ]);
      expect(await collect(session)).toEqual([
        speech,
        request("a", "Café, please."),
        speech,
        request("c", "and Tea!"),
        request("d", "for two."),
        request("e", "Actually just water."),
        ended,
      ]);
    });

    it("drops a delayed replay but allows the same words in a new turn", async () => {
      const { session } = await replay([
        speech,
        request("a", "Again"),
        { type: "turn", role: "person", text: "Again." },
        request("b", "Again!"),
        speech,
        request("c", "Again"),
        ended,
      ]);
      expect(await collect(session)).toEqual([
        speech,
        request("a", "Again"),
        { type: "turn", role: "person", text: "Again." },
        speech,
        request("c", "Again"),
        ended,
      ]);
    });

    it("stops forwarding events on provider end", async () => {
      const { session } = await replay([ended, speech]);
      expect(await collect(session)).toEqual([ended]);
    });

    it("stops forwarding events when the server closes", async () => {
      const { session } = await replay([speech, request("a", "Stop"), ended]);
      const events = session.events[Symbol.asyncIterator]();
      await events.next();
      await session.close();
      expect((await events.next()).done).toBe(true);
    });
  });
}
