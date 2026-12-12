import type { GuestHarness } from "../harness.js";
import { claudeCodeHarness } from "./claude-code.js";
import { piNativeHarness } from "./pi-native.js";

/** The harnesses a worker image can run, by the name `TANGOW_WORKER_HARNESS` selects. */
export const HARNESSES: Readonly<Record<string, GuestHarness>> = {
  "pi-native": piNativeHarness,
  "claude-code": claudeCodeHarness,
};
