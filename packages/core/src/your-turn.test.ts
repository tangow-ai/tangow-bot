import type { PendingItem } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { withDraftEdits, yourTurnItems } from "./your-turn.js";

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

describe("withDraftEdits", () => {
  const mail: PendingItem["card"] = {
    kind: "ask",
    text: "Send this mail?",
    draft: {
      app: { name: "Gmail", logo: null },
      recipients: [{ role: "to", address: "bo@example.com" }],
      subject: "Wednesday",
      body: "Could we do Wednesday?",
    },
  };

  it("shows the mail as the person sent it, not as the bot wrote it", () => {
    const sent = withDraftEdits(mail, {
      recipients: [{ role: "to", address: "cy@example.com" }],
      subject: "Thursday",
    });
    expect(sent.draft).toMatchObject({
      recipients: [{ role: "to", address: "cy@example.com" }],
      subject: "Thursday",
      body: "Could we do Wednesday?",
    });
  });
});
