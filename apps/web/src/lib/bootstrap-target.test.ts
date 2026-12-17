import { describe, expect, it } from "vitest";
import { chatTargetOfPath, initialBootstrapTarget } from "./bootstrap-target";

describe("initial bootstrap target", () => {
  it("primes the Electron root before its client-side redirect", () => {
    expect(initialBootstrapTarget("/", true)).toEqual({});
    expect(initialBootstrapTarget("/", false)).toBeNull();
  });

  it("primes browser app routes and decodes their selected bot", () => {
    expect(initialBootstrapTarget("/app", false)).toEqual({});
    expect(initialBootstrapTarget("/app/research%20bot", false)).toEqual({
      botId: "research bot",
    });
    expect(initialBootstrapTarget("/app/g/group-1", false)).toEqual({ groupId: "group-1" });
  });

  it("does not prime unrelated routes", () => {
    expect(initialBootstrapTarget("/sign-in", true)).toBeNull();
    expect(initialBootstrapTarget("/onboarding", false)).toBeNull();
    expect(initialBootstrapTarget("/app/quick", true)).toBeNull();
  });
});

describe("chat target of a path", () => {
  it("ignores the query string and the hash", () => {
    expect(chatTargetOfPath("/app/g/abc?m=e1")).toEqual({ groupId: "abc" });
    expect(chatTargetOfPath("/app/bot-1?m=e1#top")).toEqual({ botId: "bot-1" });
  });
});
