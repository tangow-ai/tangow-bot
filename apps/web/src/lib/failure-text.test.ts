import { ORPCError } from "@orpc/client";
import { afterEach, expect, it, vi } from "vitest";
import { failureText } from "./failure-text";

const debug = vi.hoisted(() => ({ on: false }));
vi.mock("./debug-mode", () => ({ getDebugMode: () => debug.on }));
afterEach(() => {
  debug.on = false;
});

const say = (error: unknown) => failureText(error, "Could not save rule");

it("keeps the technical text for debug mode", () => {
  expect(say(new Error("Failed to fetch"))).toBe("Could not save rule");
  expect(say(new ORPCError("INTERNAL_SERVER_ERROR"))).toBe("Could not save rule");
  debug.on = true;
  expect(say(new Error("Failed to fetch"))).toBe("Could not save rule (Failed to fetch)");
});

it("keeps the reason the server wrote for the person", () => {
  const taken = "A bot named Comms already exists.";
  expect(say(new ORPCError("CONFLICT", { message: taken }))).toBe(taken);
});
