import type { ThreadRow } from "@tangow/core";
import { describe, expect, it } from "vitest";
import { reopened, rowsSinceOpened } from "./exchange";

function row(id: string, role: "user" | "bot"): ThreadRow {
  return {
    item: {
      kind: "message",
      id,
      role,
      ts: "2026-12-14T09:00:00.000Z",
      blocks: [{ kind: "text", text: id }],
    },
    firstOfGroup: true,
    lastOfGroup: true,
    reactions: [],
  } as unknown as ThreadRow;
}

const ids = (rows: readonly ThreadRow[]) => rows.map((candidate) => candidate.item.id);

describe("the quick bar's exchange", () => {
  const history = [row("old-question", "user"), row("old-answer", "bot")];
  const exchange = [...history, row("question", "user"), row("answer", "bot")];

  it("shows nothing before the thread is read, then only what came after it opened", () => {
    expect(rowsSinceOpened(exchange, null)).toEqual([]);
    const opened = reopened(history, null, false);
    expect(ids(rowsSinceOpened(history, opened))).toEqual([]);
    expect(ids(rowsSinceOpened(exchange, opened))).toEqual(["question", "answer"]);
  });

  it("starts over on reopening, unless the bot is still working on the last exchange", () => {
    const opened = reopened(history, null, false);
    const running = [...history, row("question", "user")];
    expect(ids(rowsSinceOpened(running, reopened(running, opened, true)))).toEqual(["question"]);
    expect(rowsSinceOpened(exchange, reopened(exchange, opened, false))).toEqual([]);
  });
});
