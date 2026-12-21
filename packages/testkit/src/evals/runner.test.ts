import { describe, expect, it, vi } from "vitest";
import type { EvalActor, EvalApp } from "./runner.js";
import { cleanupActors } from "./runner.js";

const actors: EvalActor[] = [
  {
    botId: "root-bot",
    cookie: "root-session",
    userId: "eval-user",
    spaceId: "eval-space",
  },
];

function fixture(options: { failDisable?: boolean; failStop?: boolean; helper?: boolean } = {}) {
  const bots = [
    { id: "root-bot", userId: "eval-user", spaceId: "eval-space" },
    { id: "child-bot", userId: "eval-user", spaceId: "eval-space" },
  ];
  const runs = [
    { id: "root-run", botId: "root-bot", status: "running", trigger: "user" },
    { id: "child-run", botId: "child-bot", status: "running", trigger: "bot_message" },
    ...(options.helper
      ? [{ id: "helper-run", botId: "child-bot", status: "running", trigger: "helper" }]
      : []),
  ];
  const order: string[] = [];
  let lateChildCreated = false;
  let releaseQuietAbort!: () => void;
  const quietAbort = new Promise<void>((resolve) => {
    releaseQuietAbort = resolve;
  });
  const updateMany = vi.fn(async () => {
    order.push("disable");
    if (options.failDisable) throw new Error("database unavailable");
    return { count: 1 };
  });
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { json: { botId?: string; runId?: string } };
    if (url === "/rpc/runs/stop") {
      order.push(`stop-helper:${body.json.runId}`);
      for (const run of runs) if (run.id === body.json.runId) run.status = "cancelled";
      return Response.json({ json: { ok: true, stopped: true } });
    }
    order.push(`stop:${body.json.botId}`);
    // Like the product's Stop, a thread stop leaves helpers running.
    for (const run of runs)
      if (run.botId === body.json.botId && run.trigger !== "helper") run.status = "cancelled";
    return Response.json({ json: { ok: true } }, { status: options.failStop ? 500 : 200 });
  });
  const cancel = vi.fn(async (key: string) => {
    order.push(`cancel:${key}`);
  });
  const abort = vi.fn(async (runId: string) => {
    order.push(`abort:${runId}`);
    if (runId === "root-run" && !lateChildCreated) {
      lateChildCreated = true;
      bots.push({ id: "late-child-bot", userId: "eval-user", spaceId: "eval-space" });
      runs.push({
        id: "late-child-run",
        botId: "late-child-bot",
        status: "running",
        trigger: "bot_message",
      });
    }
    if (runId === "child-run") await quietAbort;
  });
  const findRuns = vi.fn(
    async (args: { where: { trigger?: string }; select: { status?: boolean } }) =>
      runs
        .filter((run) =>
          args.where.trigger
            ? run.trigger === args.where.trigger && run.status === "running"
            : true,
        )
        .map((run) =>
          args.where.trigger
            ? { id: run.id, userId: "eval-user", spaceId: "eval-space" }
            : args.select.status
              ? { id: run.id, status: run.status }
              : { id: run.id },
        ),
  );
  const handles = {
    app: { request },
    jobs: { cancel },
    runtime: { abort },
    prisma: {
      bot: { findMany: vi.fn(async () => bots.map((bot) => ({ ...bot }))) },
      run: { findMany: findRuns },
      routine: { updateMany, count: vi.fn(async () => 0) },
    },
  } as unknown as EvalApp;
  return {
    handles,
    order,
    updateMany,
    request,
    cancel,
    abort,
    releaseQuietAbort,
  };
}

describe("eval trial isolation", () => {
  it("awaits quiet runtime aborts and catches descendants created during root abort", async () => {
    const f = fixture();
    let settled = false;
    const cleanup = cleanupActors(f.handles, actors).then(() => {
      settled = true;
    });

    await vi.waitFor(() => expect(f.abort).toHaveBeenCalledWith("child-run"));
    expect(settled).toBe(false);
    f.releaseQuietAbort();
    await cleanup;

    expect(f.request).toHaveBeenCalledWith(
      "/rpc/threads/stop",
      expect.objectContaining({ headers: expect.objectContaining({ cookie: "root-session" }) }),
    );
    expect(f.order.indexOf("disable")).toBeLessThan(f.order.indexOf("stop:root-bot"));
    expect(f.order).toContain("stop:child-bot");
    expect(f.order).toContain("stop:late-child-bot");
    expect(f.cancel).toHaveBeenCalledWith("run:late-child-run");
    expect(f.abort).toHaveBeenCalledWith("late-child-run");
    expect(f.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ userId: "eval-user", spaceId: "eval-space" }] },
      data: { active: false, nextRunAt: null },
    });
  });

  it("stops a teammate's helper, which a thread stop leaves running", async () => {
    const f = fixture({ helper: true });
    f.releaseQuietAbort();
    await cleanupActors(f.handles, actors);

    expect(f.order).toContain("stop-helper:helper-run");
    expect(f.request).toHaveBeenCalledWith(
      "/rpc/runs/stop",
      expect.objectContaining({ headers: expect.objectContaining({ cookie: "root-session" }) }),
    );
  });

  it.each([[{ failDisable: true }], [{ failStop: true }]])(
    "attempts cancellation and fails cleanup after a cleanup operation fails",
    async (options) => {
      const f = fixture(options);
      f.releaseQuietAbort();
      await expect(cleanupActors(f.handles, actors)).rejects.toThrow("could not be stopped");
      expect(f.cancel).toHaveBeenCalledWith("run:root-run");
      expect(f.abort).toHaveBeenCalledWith("root-run");
    },
  );
});
