import { describe, expect, it } from "vitest";
import { ringDistance, ringIndex, spaceToCommit } from "./space-pager";

const at = (shownId: string, requestedId: string, rest = { resting: true, blocked: false }) =>
  spaceToCommit({ shownId, requestedId, ...rest });

describe("spaceToCommit", () => {
  it("switches to the space the pager rests on", () => {
    expect(at("work", "personal")).toBe("work");
  });

  it("waits while the finger is down or the page is still moving", () => {
    expect(at("work", "personal", { resting: false, blocked: false })).toBeUndefined();
  });

  it("follows a second swipe once the switch in flight ends", () => {
    expect(at("travel", "work", { resting: true, blocked: true })).toBeUndefined();
    expect(at("travel", "work")).toBe("travel");
  });

  it("never switches back after the space changed elsewhere", () => {
    // Home still shows the old page when the new current space arrives: nothing to commit.
    expect(at("personal", "personal")).toBeUndefined();
  });
});

describe("the looping pager", () => {
  it("shows the first page past the last, and the last before the first", () => {
    expect(ringIndex(4, 4)).toBe(0);
    expect(ringIndex(-1, 4)).toBe(3);
    expect(ringIndex(2, 4)).toBe(2);
  });

  it("hands the dot from the last page to the first as the swipe wraps", () => {
    // Halfway from the last page (3) to the copy of the first (4).
    expect(ringDistance(3.5, 3, 4)).toBeCloseTo(0.5);
    expect(ringDistance(3.5, 0, 4)).toBeCloseTo(0.5);
    expect(ringDistance(-0.25, 0, 4)).toBeCloseTo(0.25);
    expect(ringDistance(-0.25, 3, 4)).toBeCloseTo(0.75);
  });
});
