import type { ThreadRow } from "@tangow/core";
import { describe, expect, it } from "vitest";
import { openingRowCount } from "./opening-rows";

const row = (text: string) =>
  ({ item: { kind: "message", blocks: [{ kind: "text", text }] } }) as unknown as Pick<
    ThreadRow,
    "item"
  >;

describe("openingRowCount", () => {
  it("stops at the row that fills the screen", () => {
    const long = row("A sentence that wraps on a phone. ".repeat(60));
    const rows = [row("Thanks"), long, long, long];
    expect(openingRowCount(rows, 850)).toBe(2);
  });

  it("does not count what a link hides", () => {
    const source = `- [Source](https://example.test/${"path/".repeat(40)})\n`;
    expect(openingRowCount([row(source.repeat(8)), row("Hi"), row("Hello")], 850)).toBe(3);
  });

  it("draws every row of a thread too short to fill the screen", () => {
    expect(openingRowCount([row("Hi"), row("Hello")], 850)).toBe(2);
  });
});
