import { describe, expect, it } from "vitest";
import { formatCurrentTimeInstruction } from "./current-time.js";

describe("formatCurrentTimeInstruction", () => {
  it("anchors the present moment in UTC with the weekday and no sub-second noise", () => {
    const line = formatCurrentTimeInstruction(new Date("2026-09-17T14:55:41.123Z"));
    expect(line).toContain("Current date and time: Thursday, 2026-09-17T14:55:41Z (UTC).");
    expect(line).not.toContain(".123");
  });

  it.each([
    // Summer time, and an instant that is already the next day locally.
    ["Europe/Paris", "2026-07-01T10:00:00Z", "Wednesday, 2026-07-01T12:00:00+02:00 (Europe/Paris"],
    ["Asia/Tokyo", "2026-09-17T23:30:00Z", "Friday, 2026-09-18T08:30:00+09:00 (Asia/Tokyo"],
    ["Asia/Kolkata", "2026-01-01T00:00:00Z", "Thursday, 2026-01-01T05:30:00+05:30 (Asia/Kolkata"],
    [
      "Africa/Abidjan",
      "2026-01-01T00:00:00Z",
      "Thursday, 2026-01-01T00:00:00+00:00 (Africa/Abidjan",
    ],
  ])("states the local date and time in the person's zone %s", (zone, at, expected) => {
    const line = formatCurrentTimeInstruction(new Date(at), zone);
    expect(line).toContain(`Current date and time: ${expected}, the user's time zone).`);
    expect(line).not.toContain("convert it to the user's time zone");
  });

  it.each([null, "Mars/Olympus"])("falls back to UTC for the zone %s", (zone) => {
    const line = formatCurrentTimeInstruction(new Date("2026-09-17T14:55:41Z"), zone);
    expect(line).toContain("Current date and time: Thursday, 2026-09-17T14:55:41Z (UTC).");
  });

  it("tells the model not to guess the date from training data or quoted timestamps", () => {
    const line = formatCurrentTimeInstruction(new Date("2026-01-01T00:00:00Z"));
    expect(line).toContain("Never infer today's date from your training data");
    expect(line).toContain("write absolute dates");
  });

  it("defaults to the real clock", () => {
    const before = Date.now();
    const line = formatCurrentTimeInstruction();
    const match = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})Z/.exec(line);
    expect(match).not.toBeNull();
    const stamped = Date.parse(`${match![1]}Z`);
    expect(Math.abs(stamped - before)).toBeLessThan(5_000);
  });
});
