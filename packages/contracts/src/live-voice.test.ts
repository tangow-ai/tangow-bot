import { describe, expect, it } from "vitest";
import { LiveVoiceStreamEventSchema, liveVoiceContract } from "./index.js";

describe("live voice stream", () => {
  it("accepts only a bot target and bounds the offer in UTF-8 bytes", () => {
    const input = liveVoiceContract["~orpc"].inputSchema!;
    const offer = { botId: "bot", sdpOffer: "é".repeat(32_768) };
    expect(input.safeParse(offer).success).toBe(true);
    expect(input.safeParse({ ...offer, sdpOffer: `${offer.sdpOffer}a` }).success).toBe(false);
    expect(input.safeParse({ ...offer, groupId: "group" }).success).toBe(false);
    expect(input.safeParse({ botId: "bot", sdpOffer: "" }).success).toBe(false);
  });

  it("keeps the answer and end reason on their respective events", () => {
    for (const event of [
      { type: "ready", sdpAnswer: "answer" },
      { type: "heartbeat" },
      { type: "heard" },
      { type: "working", working: true },
      { type: "saying", text: "Hello", repeats: true },
      { type: "saying", text: "" },
      { type: "reports", runId: "run" },
      { type: "ended", reason: "idle" },
      { type: "ended", reason: "failure", cause: "refused" },
    ]) {
      expect(LiveVoiceStreamEventSchema.parse(event)).toEqual(event);
    }
    for (const event of [
      { type: "ready" },
      { type: "ended" },
      { type: "ended", reason: "untrusted provider text" },
      { type: "ended", reason: "failure", cause: "untrusted provider text" },
      { type: "working" },
      { type: "request", text: "private" },
    ]) {
      expect(LiveVoiceStreamEventSchema.safeParse(event).success).toBe(false);
    }
  });
});
