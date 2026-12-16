import { describe, expect, it } from "vitest";
import { spaceToCommit } from "./space-pager";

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
