import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { bundleGuest } from "@tangow/agent-run-worker/bundle";
import { afterAll } from "vitest";

let bundled: Promise<string> | undefined;

/**
 * Runs guests as child processes from the bundle production ships, in a directory with no
 * node_modules above it. Bundling once per file is far cheaper than transpiling every start.
 */
export async function bundledGuest() {
  bundled ??= mkdtemp(path.join(tmpdir(), "tangow-guest-bundle-")).then((dir) =>
    bundleGuest(path.join(dir, "agent-run-worker.mjs")),
  );
  return { mode: "child" as const, guestEntry: await bundled };
}

afterAll(async () => {
  if (bundled) await rm(path.dirname(await bundled), { recursive: true, force: true });
});
