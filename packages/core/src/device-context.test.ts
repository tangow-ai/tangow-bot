import { describe, expect, it } from "vitest";
import { deviceContextUpdate } from "./device-context.js";

describe("deviceContextUpdate", () => {
  const stored = { timezone: "Europe/Paris", locale: "fr" };

  it.each([
    ["nothing changed", { timezone: "Europe/Paris", locale: "fr" }, null],
    ["the device reports no zone", { timezone: undefined, locale: "fr" }, null],
    [
      "the person travelled",
      { timezone: "Asia/Tokyo", locale: "fr" },
      { timezone: "Asia/Tokyo", locale: "fr" },
    ],
    [
      "the UI language changed",
      { timezone: "Europe/Paris", locale: "en" },
      { timezone: "Europe/Paris", locale: "en" },
    ],
  ])("when %s", (_case, device, expected) => {
    expect(deviceContextUpdate(stored, device)).toEqual(expected);
  });
});
