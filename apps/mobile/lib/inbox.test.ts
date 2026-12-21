import { describe, expect, it } from "vitest";
import { formatThreadTime, userInitials } from "./inbox.js";

const now = new Date(2026, 7, 13, 21, 53, 0);

describe("formatThreadTime", () => {
  it.each([
    ["today, no leading zero on the hour", 0, 9, 32, "9:32"],
    ["today, afternoon", 0, 14, 44, "14:44"],
    ["yesterday", 1, 23, 59, "Yesterday"],
    ["two days ago, short weekday", 2, 10, 0, "Tue"],
    ["six days ago, short weekday", 6, 10, 0, "Fri"],
    ["a week ago, month and day", 7, 9, 0, "Aug 6"],
    ["within 12 months, no year", 20, 9, 0, "Jul 24"],
    ["over 12 months, with the year", 400, 9, 0, "Jul 9, 2025"],
  ])("%s", (_label, daysAgo, hours, minutes, expected) => {
    expect(formatThreadTime(local(now, daysAgo, hours, minutes), now)).toBe(expected);
  });

  it("returns nothing for an invalid timestamp", () => {
    expect(formatThreadTime("not-a-date", now)).toBe("");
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
