import type { ThreadItem } from "@tangow/contracts";
import { describe, expect, it, vi } from "vitest";
import { smartReplyConversation } from "./smart-reply";

vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

const ts = "2026-12-09T10:00:00.000Z";

describe("smartReplyConversation", () => {
  it("tells the keyboard who wrote each finished text message", () => {
    const items = [
      {
        kind: "message",
        role: "user",
        id: "e1",
        ts,
        source: "app",
        blocks: [{ kind: "text", text: "Hi" }],
      },
      {
        kind: "message",
        role: "user",
        id: "e2",
        ts,
        source: "app",
        authorId: "u-ana",
        blocks: [{ kind: "text", text: "Hello all" }],
      },
      {
        kind: "message",
        role: "bot",
        id: "e3",
        ts,
        botId: "b1",
        blocks: [{ kind: "image", url: "https://example.test/a.png" }],
      },
      {
        kind: "message",
        role: "bot",
        id: "e4",
        ts,
        botId: "b1",
        blocks: [{ kind: "text", text: "**Ça te va ?** 👍" }],
      },
      {
        kind: "message",
        role: "bot",
        id: "e5",
        ts,
        botId: "b1",
        live: true,
        blocks: [{ kind: "text", text: "Je" }],
      },
    ] as unknown as ThreadItem[];

    const conversation = smartReplyConversation(items, {
      threadId: "t1",
      viewerUserId: "u-me",
      viewerName: "Sam",
      creatorId: "u-me",
      botName: () => "Manta Run",
      personName: () => "Ana",
    });

    expect(conversation.entries.map(({ id, senderId, text }) => ({ id, senderId, text }))).toEqual([
      { id: "e1", senderId: "self", text: "Hi" },
      { id: "e2", senderId: "user:u-ana", text: "Hello all" },
      { id: "e4", senderId: "bot:b1", text: "Ça te va ?" },
    ]);
    expect(conversation.names).toEqual({ self: "Sam", "user:u-ana": "Ana", "bot:b1": "Manta Run" });
  });
  const options = {
    threadId: "t1",
    viewerUserId: "u-me",
    viewerName: undefined,
    creatorId: "u-me",
    botName: () => undefined,
    personName: () => undefined,
  };
  const message = (id: string, role: "user" | "bot", blocks: unknown[]) =>
    ({
      kind: "message",
      role,
      id,
      ts,
      source: "app",
      botId: "b1",
      blocks,
    }) as unknown as ThreadItem;

  it("offers nothing to answer when the last message has no words", () => {
    const items = [
      message("e1", "bot", [{ kind: "text", text: "Rouge ou bleu ?" }]),
      message("e2", "user", [{ kind: "image", url: "https://example.test/a.png" }]),
    ];

    expect(smartReplyConversation(items, options).entries).toEqual([]);
  });

  it("keeps the question that ends a long reply", () => {
    const report = `${"Détail du rapport. ".repeat(400)}On l'envoie ?`;

    const [entry] = smartReplyConversation(
      [message("e1", "bot", [{ kind: "text", text: report }])],
      options,
    ).entries;

    expect(entry?.text.endsWith("On l'envoie ?")).toBe(true);
  });
});
