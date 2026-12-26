import { configDefaults, defineConfig } from "vitest/config";
import type { TestSpecification } from "vitest/node";
import { BaseSequencer } from "vitest/node";

/** Deals neighbours to different shards: the slow suites share a folder, and hashing piled them up. */
class AlternatingSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const { index, count } = this.ctx.config.shard!;
    return files
      .toSorted((a, b) => (a.moduleId < b.moduleId ? -1 : 1))
      .filter((_, position) => position % count === index - 1);
  }
}

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./packages/testkit/src/pin-test-env.ts"],
    include: [
      "packages/*/src/**/*.test.{ts,tsx}",
      "infra/sandboxes/computer/e2b/**/*.test.ts",
      "infra/sandboxes/supervisor/src/**/*.test.ts",
      "infra/updater/src/**/*.test.ts",
      "apps/desktop/src/**/*.test.ts",
      "apps/desktop-new/src/**/*.test.ts",
      "apps/web/src/**/*.test.{ts,tsx}",
      "apps/mobile/lib/**/*.test.ts",
      "apps/mobile/plugins/**/*.test.js",
      "apps/api/src/**/*.test.ts",
      "apps/agent-run-worker/src/**/*.test.ts",
    ],
    // Without a database every test in these files skips, after importing the whole API.
    exclude: process.env.VERIFY_DATABASE
      ? configDefaults.exclude
      : [...configDefaults.exclude, "**/*.postgres.test.ts"],
    sequence: { sequencer: AlternatingSequencer },
    // Vitest leaves a core free for whoever sits at the machine; on a runner it only idles.
    maxWorkers: process.env.CI ? "100%" : undefined,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
