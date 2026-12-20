import { describe, expect, it, vi } from "vitest";
import { spaceFold, spaceFoldKey, stuckSpaceIndex } from "./all-spaces";

// The inbox helpers it reads sit beside the native client, which never loads here.
vi.mock("./api", () => ({}));

describe("stuckSpaceIndex", () => {
  const tops = [8, 400, 900];

  it("names no space while the list rests at its start", () => {
    expect(stuckSpaceIndex(tops, 0)).toBe(-1);
  });

  it("names the last space whose name reached the header", () => {
    expect(stuckSpaceIndex(tops, 10)).toBe(0);
    expect(stuckSpaceIndex(tops, 399)).toBe(1);
    expect(stuckSpaceIndex(tops, 2000)).toBe(2);
  });
});

describe("spaceFold", () => {
  // Only what the fold reads; the rest of a bot does not matter here.
  const unread = {
    id: "work",
    bots: [{ id: "b", unread: true }],
    groups: [],
  } as unknown as Parameters<typeof spaceFold>[0];

  it("marks a folded space that hides a new chat", () => {
    expect(spaceFold(unread, new Set([spaceFoldKey("work")]))).toEqual({
      folded: true,
      news: true,
    });
  });

  it("says nothing new on an open space, whose rows show it", () => {
    expect(spaceFold(unread, new Set())).toEqual({ folded: false, news: false });
  });

  it("leaves the primary bot to its own tab", () => {
    expect(spaceFold(unread, new Set([spaceFoldKey("work")]), "b").news).toBe(false);
  });
});
