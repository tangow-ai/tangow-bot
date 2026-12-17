import { describe, expect, it } from "vitest";
import { chatRowTime, chatRowTone } from "./chat-row.js";

describe("chatRowTone", () => {
  it.each([
    [{ unread: true }, "new"],
    [{ unread: false }, "read"],
    [{ unread: true, muted: true }, "muted"],
    [{ unread: false, muted: true }, "muted"],
  ] as const)("%o reads %s", (chat, tone) => {
    expect(chatRowTone(chat)).toBe(tone);
  });
});

describe("chatRowTime", () => {
  const now = new Date(2026, 11, 16, 18, 0);
  const at = (day: number, hour = 8) => new Date(2026, 11, day, hour, 52).toISOString();

  it.each([
    [at(16), "8:52 AM"],
    [at(15, 23), "Yesterday"],
    [at(13), "Sun"],
    [at(9), "Dec 9"],
  ])("%s reads %s in English", (iso, label) => {
    expect(chatRowTime(iso, "en", now)).toBe(label);
  });

  it("follows the reader's language", () => {
    expect(chatRowTime(at(15), "fr", now)).toBe("Hier");
    expect(chatRowTime(at(13), "fr", now)).toBe("Dim.");
  });

  it("shows nothing for a stamp it cannot read", () => {
    expect(chatRowTime("not a date", "en", now)).toBe("");
  });
});
