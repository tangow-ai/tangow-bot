import { SessionEntrySchema } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { activityPromptSnippet, mapRun } from "./runs.js";

const envelope = {
  id: "entry-1",
  sessionId: "session-1",
  seq: 1,
  parentId: "entry-0",
  ts: "2026-10-01T09:00:00.000Z",
};

describe("run activity copy", () => {
  it.each([
    ["user", [{ kind: "text", text: "Check mail" }], "Check mail"],
    [
      "user",
      [{ kind: "text", text: "[Inbound Event: x]\n\nMy own text" }],
      "[Inbound Event: x] My own text",
    ],
    ["follow_up", [{ kind: "text", text: "Try again" }], "Try again"],
    [
      "user",
      [{ kind: "file", artifactId: "doc", name: "a.pdf", size: 9, mimeType: "application/pdf" }],
      "a.pdf",
    ],
    ["user", [{ kind: "image", artifactId: "img", name: "a.png", mimeType: "image/png" }], ""],
    [
      "user",
      [{ kind: "text", text: "Check mail\n\nUse these connectors if relevant: Gmail." }],
      "Check mail",
    ],
    ["user", [{ kind: "text", text: "Use these connectors if relevant: Gmail." }], ""],
    [
      "messaging",
      [
        {
          kind: "channel_message",
          provider: "phone",
          channelId: "group",
          fromAddress: "sender",
          fromLabel: "Scout",
          text: "Ready?",
        },
      ],
      "Scout: Ready?",
    ],
    ["follow_up", null, ""],
    ["skill", null, "Export"],
  ] as const)("uses the visible source for %s with %j", (trigger, blocks, expected) => {
    const source =
      blocks &&
      SessionEntrySchema.parse({
        ...envelope,
        type: "user.message",
        payload: { blocks, source: "app" },
      });
    expect(
      activityPromptSnippet({
        trigger,
        source,
        prompt:
          trigger === "skill"
            ? "Run taught skill: Export\nThis is a safe test run."
            : "Internal prompt",
      }),
    ).toBe(expected);
  });

  it("uses the visible group handoff and spawn brief", () => {
    const source = SessionEntrySchema.parse({
      ...envelope,
      type: "handoff",
      botId: "sender",
      runId: "previous",
      payload: { fromBotId: "sender", toBotId: "target", text: "Review this", hop: 1 },
    });
    expect(activityPromptSnippet({ trigger: "follow_up", prompt: "internal", source })).toBe(
      "Review this",
    );
    expect(activityPromptSnippet({ trigger: "spawn", prompt: "Plan the trip" })).toBe(
      "Plan the trip",
    );
  });

  it("keeps an unnamed background task's brief", () => {
    expect(
      activityPromptSnippet({
        trigger: "helper",
        prompt: "Find flights",
        externalConversation: { displayName: "#support" },
      }),
    ).toBe("Find flights");
  });

  it("presents structured agent messages instead of their internal wake prompt", () => {
    expect(
      activityPromptSnippet({
        trigger: "bot_message",
        prompt: "[bot] A message just arrived from another bot with internal routing data",
        source: SessionEntrySchema.parse({
          ...envelope,
          type: "bot.message.received",
          payload: {
            from: { kind: "bot", botId: "maya", name: "Maya" },
            fromSessionId: "session-maya",
            fromEntryId: "entry-maya",
            text: "Please check the release workflow.",
            intent: "request",
            hop: 1,
            exchangeId: "entry-maya",
          },
        }),
      }),
    ).toBe("Maya asked: Please check the release workflow.");
  });

  it("fails closed when an agent message has no valid structured source", () => {
    expect(
      activityPromptSnippet({
        trigger: "bot_message",
        prompt: "[bot] private internal routing envelope",
        source: SessionEntrySchema.parse({
          ...envelope,
          type: "user.message",
          payload: { blocks: [{ kind: "text", text: "not a peer message" }], source: "app" },
        }),
      }),
    ).toBe("");
  });
});

describe("run activity notification preference", () => {
  it("silences a group's run only for the person who muted it", () => {
    const now = new Date("2026-12-12T09:00:00.000Z");
    const row = (mutedBy: string[]) =>
      ({
        id: "run-1",
        userId: "user-1",
        botId: "bot-1",
        threadId: "thread-1",
        status: "completed",
        trigger: "user_message",
        error: null,
        routineId: null,
        sourceMessageId: null,
        sourceMessage: null,
        createdAt: now,
        updatedAt: now,
        startedAt: now,
        completedAt: now,
        bot: { name: "Atlas", archivedAt: null, notifyOnFinish: false },
        task: { prompt: "Hello", helperName: null },
        routine: null,
        thread: {
          groupId: "group-1",
          group: { name: "Trip", people: mutedBy.map((userId) => ({ userId })) },
        },
      }) as unknown as Parameters<typeof mapRun>[0];

    expect(mapRun(row(["user-2"])).notificationsEnabled).toBe(true);
    expect(mapRun(row(["user-1"])).notificationsEnabled).toBe(false);
  });
});
