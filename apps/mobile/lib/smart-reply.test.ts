import type { MessageBlock } from "@tangow/contracts";
import { EntryId } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { smartReplyConversation } from "./smart-reply";

const ts = "2026-12-09T10:00:00.000Z";
const options = {
  threadId: "t1",
  viewerUserId: "u-me",
  viewerName: "Sam",
  creatorId: "u-me",
  botName: () => "Manta Run",
  personName: () => "Ana",
};
const photo: MessageBlock = {
  kind: "image",
  artifactId: "a1",
  mimeType: "image/png",
  name: "a.png",
};

function bot(id: string, ...blocks: MessageBlock[]) {
  return {
    item: { kind: "message", role: "bot", id: EntryId.parse(id), ts, botId: "b1", blocks },
  } as const;
}

function person(id: string, text: string, authorId?: string) {
  const blocks: MessageBlock[] = [{ kind: "text", text }];
  return {
    item: {
      kind: "message",
      role: "user",
      id: EntryId.parse(id),
      ts,
      source: "app",
      authorId,
      blocks,
    },
  } as const;
}

describe("smartReplyConversation", () => {
  it("tells the keyboard who wrote each finished text message", () => {
    const rows = [
      person("e1", "Hi"),
      person("e2", "Hello all", "u-ana"),
      {
        item: {
          ...person("agent", "Check the time").item,
          source: "channel" as const,
          agent: { name: "Relay" },
        },
      },
      bot("e3", photo),
      bot("e4", { kind: "ask", text: "**Ça te va ?** 👍" }),
    ];
    const conversation = smartReplyConversation(rows, options);

    expect(conversation.entries.map(({ id, senderId, text }) => ({ id, senderId, text }))).toEqual([
      { id: "e1", senderId: "self", text: "Hi" },
      { id: "e2", senderId: "user:u-ana", text: "Hello all" },
      { id: "agent", senderId: "agent:Relay", text: "Check the time" },
      { id: "e4", senderId: "bot:b1", text: "Ça te va ?" },
    ]);
    expect(conversation.names).toEqual({
      self: "Sam",
      "agent:Relay": "Relay",
      "user:u-ana": "Ana",
      "bot:b1": "Manta Run",
    });
  });

  it("does not pass what the voice said alone for the bot's words", () => {
    const { item } = bot("e2", { kind: "text", text: "Lisbon." });
    const rows = [
      bot("e1", { kind: "text", text: "Done." }),
      { item: { ...item, voice: true } as const },
    ];
    const { entries, names } = smartReplyConversation(rows, options);
    expect(entries.map((entry) => entry.senderId)).toEqual(["bot:b1", "voice"]);
    expect(names).toEqual({ self: "Sam", "bot:b1": "Manta Run" });
  });

  it("keeps the most recent six messages with words in chronological order", () => {
    const rows = Array.from({ length: 7 }, (_, i) => person(String(i), "Hi"));
    const conversation = smartReplyConversation(
      [...rows, bot("photo", photo), person("7", "Bye")],
      options,
    );
    expect(conversation.entries.map((entry) => entry.id)).toEqual(["2", "3", "4", "5", "6", "7"]);
  });

  it("offers nothing to answer when the last message has no words", () => {
    const rows = [person("e1", "Rouge ou bleu ?"), bot("e2", photo)];
    expect(smartReplyConversation(rows, options).entries).toEqual([]);
  });

  it("keeps the question that ends a long reply", () => {
    const report = `${"Détail du rapport. ".repeat(400)}On l'envoie ?`;
    const [entry] = smartReplyConversation(
      [bot("e1", { kind: "text", text: report })],
      options,
    ).entries;
    expect(entry?.text.endsWith("On l'envoie ?")).toBe(true);
  });
});
