import { afterEach, expect, it, vi } from "vitest";
import { failureText } from "./failure-text";
import { explainedError } from "./server-error";

const debug = vi.hoisted(() => ({ on: false }));
vi.mock("./debug-mode", () => ({ getDebugMode: () => debug.on }));
afterEach(() => {
  debug.on = false;
});

const say = (error: unknown) => failureText(error, "Could not create bot");

it("keeps the technical text for debug mode", () => {
  expect(say(new Error("Network request failed"))).toBe("Could not create bot");
  debug.on = true;
  expect(say(new Error("Network request failed"))).toBe(
    "Could not create bot (Network request failed)",
  );
});

it("keeps the reason written for the person", () => {
  const taken = "A bot named Comms already exists.";
  expect(say(explainedError(taken))).toBe(taken);
});
