import { describe, expect, it } from "vitest";
import { botTag, formatThreadTime, userInitials } from "./inbox.js";

const now = new Date(2026, 7, 13, 21, 53, 0);

describe("formatThreadTime", () => {
  it("shows a 24-hour clock for today", () => {
    expect(formatThreadTime(local(now, 0, 14, 44), now)).toBe("14:44");
  });

  it("shows the weekday within the past week", () => {
    expect(formatThreadTime(local(now, 2, 10, 0), now)).toBe("Tuesday");
  });

  it("shows a short date when older than a week", () => {
    expect(formatThreadTime(local(now, 20, 9, 0), now)).toBe("Jul 24");
  });

  it("returns nothing for an invalid timestamp", () => {
    expect(formatThreadTime("not-a-date", now)).toBe("");
  });
});

describe("botTag", () => {
  it("keeps short titles that differ from the name", () => {
    expect(botTag("Improves SEO", "SEO Bot")).toBe("Improves SEO");
    expect(botTag("test", "Slack bot")).toBe("test");
  });

  it("hides empty, duplicate, or long titles", () => {
    expect(botTag("", "Chief")).toBe("");
    expect(botTag("Chief", "Chief")).toBe("");
    expect(botTag("Lets me know whats happening in my inbox", "Slack bot")).toBe("");
  });
});

describe("userInitials", () => {
  it("uses the first letter of each word", () => {
    expect(userInitials("Elie Steinbock")).toBe("ES");
    expect(userInitials("Ada")).toBe("A");
    expect(userInitials("")).toBe("?");
  });
});

function local(base: Date, daysAgo: number, hours: number, minutes: number) {
  const date = new Date(base);
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}
