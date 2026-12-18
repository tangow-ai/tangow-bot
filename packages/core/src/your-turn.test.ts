import type { PendingItem } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { yourTurnItems } from "./your-turn.js";

const card = (entryId: string, createdAt: string): PendingItem => ({
  botId: "bot-1",
  botName: "Helper",
  avatarCharacter: null,
  groupId: null,
  groupName: null,
  runId: "run-1",
  entryId,
  card: { kind: "ask", text: "Which day?" },
  createdAt,
});

describe("yourTurnItems", () => {
  it("shows an empty queue when an older server omits pending cards", () => {
    expect(yourTurnItems([{ id: "a", name: "Personal" }])).toEqual([]);
  });

  it("merges every space into one queue, the longest wait first", () => {
    const items = yourTurnItems([
      { id: "a", name: "Personal", pending: [card("late", "2026-01-05T00:00:00.000Z")] },
      { id: "b", name: "Work", pending: [card("early", "2026-01-01T00:00:00.000Z")] },
    ]);
    expect(items.map((item) => [item.entryId, item.spaceId, item.spaceName])).toEqual([
      ["early", "b", "Work"],
      ["late", "a", "Personal"],
    ]);
  });
});
