import { describe, expect, it } from "vitest";
import { plateBeats } from "./index.js";

describe("plate beats", () => {
  it("plays frames 2 and 3 from the welcome to sign-up", () => {
    expect(plateBeats("welcome", "signup", false)).toEqual([
      [2, 150],
      [3, 150],
    ]);
  });

  it("plays nothing backward, without a step to come from, or under reduced motion", () => {
    expect(plateBeats("signup", "welcome", false)).toEqual([]);
    expect(plateBeats("check", "signup", false)).toEqual([]);
    expect(plateBeats(undefined, "signup", false)).toEqual([]);
    expect(plateBeats("welcome", "signup", true)).toEqual([]);
  });
});
