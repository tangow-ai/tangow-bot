import type { BackgroundJobHandlers } from "@tangow/adapter-kit";
import { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphileJobPublisher, GraphileJobWorkerHost } from "./wakeup.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

let pool: Pool | undefined;
function testPool(): Pool {
  pool ??= new Pool({ connectionString: databaseUrl, max: 4 });
  return pool;
}
afterEach(async () => {
  await pool?.end();
  pool = undefined;
});

function handlers(overrides: Partial<BackgroundJobHandlers> = {}): BackgroundJobHandlers {
  return {
    "run.continue": vi.fn(async () => undefined),
    "routine.wakeup": vi.fn(async () => undefined),
    "computer.update": vi.fn(async () => undefined),
    "computer.sleep": vi.fn(async () => undefined),
    "computer.screen-sleep": vi.fn(async () => undefined),
    "computer.control-expire": vi.fn(async () => undefined),
    "skill.teaching-expire": vi.fn(async () => undefined),
    "memory.night": vi.fn(async () => undefined),
    "history.compact": vi.fn(async () => undefined),
    "messaging.deliver": vi.fn(async () => undefined),
    "link.preview": vi.fn(async () => undefined),
    ...overrides,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function waitFor(assertion: () => void, timeoutMs = 10_000): Promise<void> {
  await vi.waitFor(assertion, { timeout: timeoutMs, interval: 25 });
}

describePostgres("Graphile background jobs (PostgreSQL contract)", () => {
  it("preserves an overdue night across reconciliation but activates immediately", async () => {
    const publisher = new GraphileJobPublisher(testPool());
    const job = {
      name: "memory.night" as const,
      payload: { userId: "due" },
      replaceKey: "memory.night:due",
    };
    const runAt = async () =>
      (
        await testPool().query("SELECT run_at FROM graphile_worker.jobs WHERE key = $1", [
          job.replaceKey,
        ])
      ).rows[0].run_at;
    try {
      const due = new Date(Date.now() - 3600000);
      const future = new Date(Date.now() + 3600000);
      await publisher.enqueue({ ...job, availableAt: due });
      await publisher.enqueue({ ...job, availableAt: future });
      expect(await runAt()).toEqual(due);
      await publisher.cancel(job.replaceKey);
      await publisher.enqueue({ ...job, availableAt: future });
      await publisher.enqueue(job);
      expect(+(await runAt())).toBeLessThan(+future);
    } finally {
      await publisher.cancel(job.replaceKey);
      await publisher.close();
    }
  });

  it.each(["during", "after"])(
    "keeps a retry when reconciliation runs %s an interrupted night",
    async (tick) => {
      const publisher = new GraphileJobPublisher(testPool());
      const host = new GraphileJobWorkerHost(testPool(), { concurrency: 1, pollInterval: 25 });
      const job = {
        name: "memory.night" as const,
        payload: { userId: "retry" },
        replaceKey: "memory.night:retry",
      };
      const tomorrow = new Date(Date.now() + 86400000);
      const reconcile = () => publisher.enqueue({ ...job, availableAt: tomorrow });
      const interrupted = deferred();
      try {
        await host.start(
          handlers({
            "memory.night": async () => {
              if (tick === "during") await reconcile();
              interrupted.resolve();
              throw new Error("interrupted");
            },
          }),
        );
        await publisher.enqueue(job);
        await interrupted.promise;
        await host.stop();
        if (tick === "after") await reconcile();
        const { rows } = await testPool().query(
          "SELECT attempts, max_attempts, run_at FROM graphile_worker.jobs WHERE key = $1",
          [job.replaceKey],
        );
        expect(rows).toMatchObject([{ attempts: 1, max_attempts: 32767 }]);
        expect(+rows[0].run_at).toBeLessThan(+tomorrow);
      } finally {
        await host.stop();
        await publisher.cancel(job.replaceKey);
        await publisher.close();
      }
    },
  );

  it("serializes one person’s nights across workers while another person can start", async () => {
    const publisher = new GraphileJobPublisher(testPool());
    const host = new GraphileJobWorkerHost(testPool(), { concurrency: 2, pollInterval: 25 });
    const entered = deferred(),
      release = deferred(),
      other = deferred(),
      finished = deferred();
    const seen: string[] = [];
    const queue = (userId: string) =>
      publisher.enqueue({
        name: "memory.night",
        payload: { userId },
        replaceKey: `memory.night:${userId}`,
      });
    try {
      await host.start(
        handlers({
          "memory.night": async ({ userId }) => {
            seen.push(userId);
            if (userId === "other") other.resolve();
            else if (seen.length === 1) {
              entered.resolve();
              await release.promise;
            } else finished.resolve();
          },
        }),
      );
      await queue("first");
      await entered.promise;
      await queue("first");
      await queue("other");
      await other.promise;
      expect(seen).toEqual(["first", "other"]);
      release.resolve();
      await finished.promise;
    } finally {
      release.resolve();
      await host.stop();
      await publisher.close();
    }
  });

  it("waits for an active handler during graceful shutdown", async () => {
    const publisher = new GraphileJobPublisher(testPool());
    const host = new GraphileJobWorkerHost(testPool(), { concurrency: 1, pollInterval: 25 });
    const entered = deferred();
    const release = deferred();
    let completed = false;
    const target = handlers({
      "run.continue": async () => {
        entered.resolve();
        await release.promise;
        completed = true;
      },
    });

    try {
      await host.start(target);
      await publisher.enqueue({ name: "run.continue", payload: { runId: "graceful-stop" } });
      await entered.promise;

      let stopped = false;
      const stopping = host.stop().then(() => {
        stopped = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(stopped).toBe(false);

      release.resolve();
      await stopping;
      expect(completed).toBe(true);
    } finally {
      release.resolve();
      await host.stop();
      await publisher.close();
    }
  });

  it("replaces a keyed delayed job without running the old payload or schedule", async () => {
    const publisher = new GraphileJobPublisher(testPool());
    const host = new GraphileJobWorkerHost(testPool(), { concurrency: 1, pollInterval: 25 });
    const received: string[] = [];
    const target = handlers({
      "computer.sleep": async ({ computerId }) => {
        received.push(computerId);
      },
    });
    const key = `contract:replacement:${Date.now()}`;

    try {
      await host.start(target);
      await publisher.enqueue({
        name: "computer.sleep",
        payload: { computerId: "old" },
        availableAt: new Date(Date.now() + 300),
        replaceKey: key,
      });
      await publisher.enqueue({
        name: "computer.sleep",
        payload: { computerId: "replacement" },
        availableAt: new Date(Date.now() + 800),
        replaceKey: key,
      });

      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(received).toEqual([]);
      await waitFor(() => expect(received).toEqual(["replacement"]));
    } finally {
      await host.stop();
      await publisher.cancel(key).catch(() => undefined);
      await publisher.close();
    }
  });

  it("removes a keyed delayed job before a worker can run it", async () => {
    const publisher = new GraphileJobPublisher(testPool());
    const host = new GraphileJobWorkerHost(testPool(), { concurrency: 1, pollInterval: 25 });
    const target = handlers();
    const key = `contract:cancellation:${Date.now()}`;

    try {
      await host.start(target);
      await publisher.enqueue({
        name: "computer.sleep",
        payload: { computerId: "cancelled" },
        availableAt: new Date(Date.now() + 300),
        replaceKey: key,
      });
      await publisher.cancel(key);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(target["computer.sleep"]).not.toHaveBeenCalled();
    } finally {
      await host.stop();
      await publisher.close();
    }
  });

  it("persists a handler failure and retries the job successfully", async () => {
    const publisher = new GraphileJobPublisher(testPool());
    const host = new GraphileJobWorkerHost(testPool(), { concurrency: 1, pollInterval: 25 });
    let attempts = 0;
    const target = handlers({
      "run.continue": async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("intentional contract-test failure");
      },
    });
    const key = `contract:retry:${Date.now()}`;

    try {
      await host.start(target);
      await publisher.enqueue({
        name: "run.continue",
        payload: { runId: "retry" },
        replaceKey: key,
      });
      await waitFor(() => expect(attempts).toBe(2), 15_000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(attempts).toBe(2);
    } finally {
      await host.stop();
      await publisher.cancel(key).catch(() => undefined);
      await publisher.close();
    }
  });
});
