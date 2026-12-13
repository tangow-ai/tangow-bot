import { createLogger, createTestSink, installLogger } from "@tangow/logging";
import { beforeEach, describe, expect, it } from "vitest";
import type { SessionEntryRow } from "./sessions.js";
import { sessionEntryFromRow } from "./sessions.js";

const sink = createTestSink();

beforeEach(() => {
  sink.events.length = 0;
  installLogger(createLogger({ service: "tangow", sinks: [sink] }));
});

function row(id: string, seq: number, type: string, payload: unknown): SessionEntryRow {
  return {
    id,
    sessionId: "session-1",
    seq,
    parentId: seq === 0 ? null : `entry-${seq - 1}`,
    type,
    payload,
    botId: "bot-1",
    runId: "run-1",
    createdAt: new Date("2026-12-13T10:00:00.000Z"),
  };
}

/** Entries of one thread, ids prefixed so the once-per-entry warning is fresh for each test. */
function thread(prefix: string) {
  const known = row(`${prefix}-0`, 0, "assistant.text", {
    blocks: [{ kind: "text", text: "Hello" }],
  });
  const laterCard = row(`${prefix}-1`, 1, "assistant.ask", {
    block: {
      kind: "ask",
      text: "Create a channel?",
      proposal: "from_a_later_release",
      actions: [{ id: "allow", label: "Create" }],
    },
  });
  const laterBlock = row(`${prefix}-2`, 2, "assistant.text", {
    blocks: [
      { kind: "text", text: "Kept" },
      { kind: "from_a_later_release", secret: "never logged" },
    ],
  });
  return { known, laterCard, laterBlock };
}

describe("sessionEntryFromRow with kinds this build does not know", () => {
  it("decodes a thread holding known and later-release entries", () => {
    const { known, laterCard, laterBlock } = thread("decode");
    const entries = [known, laterCard, laterBlock].map(sessionEntryFromRow);
    expect(entries.map((entry) => entry.type)).toEqual([
      "assistant.text",
      "assistant.ask",
      "assistant.text",
    ]);
    expect(entries[1]?.payload).toMatchObject({
      block: { kind: "ask", text: "Create a channel?" },
    });
    expect(entries[2]?.payload).toMatchObject({ blocks: [{ kind: "text", text: "Kept" }] });
  });

  it("warns once per entry and kind, with the entry id and the kind only", () => {
    const { laterCard, laterBlock } = thread("warn");
    for (let read = 0; read < 3; read++) [laterCard, laterBlock].map(sessionEntryFromRow);
    expect(sink.events.map(({ level, message, ...rest }) => ({ level, message, ...rest }))).toEqual(
      [
        expect.objectContaining({ level: "warn", entryId: "warn-1", kind: "from_a_later_release" }),
        expect.objectContaining({ level: "warn", entryId: "warn-2", kind: "from_a_later_release" }),
      ],
    );
    expect(JSON.stringify(sink.events)).not.toContain("never logged");
  });

  it("does not warn on a thread it fully knows", () => {
    const { known } = thread("quiet");
    sessionEntryFromRow(known);
    expect(sink.events).toEqual([]);
  });
});
