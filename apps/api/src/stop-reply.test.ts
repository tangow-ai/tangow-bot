import { InMemoryRealtimeFanout } from "@tangow/adapters";
import { reduceProgressLayer } from "@tangow/core";
import { createThreadEvents, progressSinceLastEntry } from "@tangow/db";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { startWorkerRun } from "../../../packages/testkit/src/worker-run-fixture.js";
import { resolveThreadTarget, stopThreadRuns } from "./thread-target.js";

it("removes a live reply on another device when Stop interrupts generation", async () => {
  const release = Promise.withResolvers<void>();
  const run = await startWorkerRun({
    computerScope: "none",
    steps: [
      {
        expect() {},
        response: {
          type: "tool",
          id: "reply",
          name: "message_user",
          arguments: { message: "An interrupted reply." },
          argumentChunks: ['{"message":"An', " interrupted", ' reply."}'],
          afterArgumentChunk: async () => release.promise,
        },
      },
    ],
  });
  onTestFinished(() => run.close());
  const actor = {
    userId: run.userId,
    spaceId: run.spaceId,
    email: "worker@example.test",
    isDeploymentOwner: false,
  };
  const events = createThreadEvents(run.prisma, new InMemoryRealtimeFanout());
  const runId = await run.send("Write a reply.");
  const working = run.continueRun(runId);
  try {
    const target = await resolveThreadTarget(run.prisma, actor, { botId: run.bot.id });
    const preview = await vi.waitFor(
      async () => {
        const progress = await progressSinceLastEntry(run.prisma, run.thread.id, [runId]);
        const event = progress.at(-1);
        assert(event?.payload.text === "An");
        return event;
      },
      { timeout: 5000 },
    );
    // The subscriber is waiting for a push. Its fallback poll is 30 seconds away.
    const feed = events.follow(run.thread.id, preview.seq - 1, AbortSignal.timeout(2000));
    try {
      const first = await feed.next();
      assert(!first.done);
      const live = reduceProgressLayer(new Map(), first.value);
      expect(live.has(runId)).toBe(true);
      const next = feed.next();
      await stopThreadRuns({ ...run, events }, actor, target);
      const ended = await next;
      assert(!ended.done, "Stop did not wake the other device");
      expect(reduceProgressLayer(live, ended.value).has(runId)).toBe(false);
    } finally {
      await feed.return(undefined);
    }
  } finally {
    release.resolve();
    await working;
  }
  expect((await run.runEntries(runId)).some((entry) => entry.type === "assistant.text")).toBe(
    false,
  );
  expect(await progressSinceLastEntry(run.prisma, run.thread.id, [runId])).toEqual([]);
});
