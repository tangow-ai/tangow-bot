import type { YourTurnItem } from "@tangow/core";
import { describe, expect, it } from "vitest";
import type { Answered, Phase } from "./your-turn-feed.js";
import { visibleItems } from "./your-turn-feed.js";

const card = (entryId: string, createdAt: string) =>
  ({ entryId, createdAt, card: { status: "pending" } }) as unknown as YourTurnItem;
const doneAs = (phase: Phase, ...items: YourTurnItem[]) =>
  new Map<string, Answered>(items.map((item) => [item.entryId, { item, phase }]));

describe("visibleItems", () => {
  it("keeps an answered card once the server stops listing it", () => {
    const a = card("a", "2026-01-01");
    expect(visibleItems([], doneAs("answered", a))).toEqual([a]);
  });

  it("shows the answered version of a card the server still lists", () => {
    const a = card("a", "2026-01-01");
    const answered = { ...a, card: { status: "answered" } } as unknown as YourTurnItem;
    expect(visibleItems([a], doneAs("answered", answered))).toEqual([answered]);
  });

  it("hides a folded card while the server still lists it", () => {
    const a = card("a", "2026-01-01");
    const b = card("b", "2026-01-02");
    expect(visibleItems([a, b], doneAs("gone", a))).toEqual([b]);
  });

  it("orders listed and unlisted cards by creation", () => {
    const early = card("early", "2026-01-01");
    const mid = card("mid", "2026-01-02");
    const late = card("late", "2026-01-03");
    expect(visibleItems([early, late], doneAs("answered", mid)).map((i) => i.entryId)).toEqual([
      "early",
      "mid",
      "late",
    ]);
  });
});
