import { randomUUID } from "node:crypto";
import { UNNAMED_HELPER } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { createDb } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listBotActivity } from "./bot-activity.js";
import { stopBackgroundTask } from "./runs.js";
import type { ThreadTarget } from "./thread-target.js";
import { stopThreadRuns } from "./thread-target.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("background tasks (PostgreSQL)", () => {
  const suffix = randomUUID();
  const ana = `ana-${suffix}`;
  const ben = `ben-${suffix}`;
  const organizationId = `org-${suffix}`;
  const spaceId = `space-${suffix}`;
  const actorOf = (userId: string, space = spaceId): Actor => ({
    userId,
    spaceId: space,
    email: `${userId}@tangow.test`,
    isDeploymentOwner: false,
  });
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let botId: string;
  let threadId: string;
  let sharedBotId: string;
  let benThreadId: string;
  const jobs = { cancel: vi.fn(async (_key: string) => {}), enqueue: vi.fn() };

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    for (const id of [ana, ben]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@tangow.test`, emailVerified: false },
      });
    }
    await prisma.organization.create({
      data: { id: organizationId, name: "Tasks", slug: organizationId, createdAt: new Date() },
    });
    await prisma.space.create({
      data: { id: spaceId, organizationId, name: "General", createdByUserId: ana },
    });
    const bot = await prisma.bot.create({
      data: { spaceId, userId: ana, name: "Scout", color: "#00C46A" },
    });
    botId = bot.id;
    threadId = (await prisma.thread.create({ data: { spaceId, userId: ana, botId } })).id;
    const shared = await prisma.bot.create({
      data: { spaceId, userId: ana, name: "Shared", color: "#00C46A", visibility: "space" },
    });
    sharedBotId = shared.id;
    benThreadId = (
      await prisma.thread.create({ data: { spaceId, userId: ben, memberBotId: sharedBotId } })
    ).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: { in: [ana, ben] } } });
    await close();
  });

  async function makeRun(
    trigger: string,
    status: string,
    over: {
      userId?: string;
      botId?: string;
      threadId?: string;
      parentRunId?: string;
      helperName?: string;
    } = {},
  ) {
    const owner = over.userId ?? ana;
    const bot = over.botId ?? botId;
    const thread = over.threadId ?? threadId;
    const task = await prisma.task.create({
      data: {
        spaceId,
        botId: bot,
        threadId: thread,
        userId: owner,
        prompt: "Find flights to Lisbon",
        helperName: over.helperName ?? null,
        status: status === "queued" ? "queued" : "running",
      },
    });
    return prisma.run.create({
      data: {
        spaceId,
        botId: bot,
        threadId: thread,
        taskId: task.id,
        userId: owner,
        status,
        trigger,
        parentRunId: over.parentRunId ?? null,
        ...(status === "completed" ? { completedAt: new Date() } : {}),
      },
    });
  }

  const statusOf = async (id: string) =>
    (await prisma.run.findUniqueOrThrow({ where: { id } })).status;

  describe("runs.stop", () => {
    it("cancels the caller's active background task with its sync helpers and its job", async () => {
      jobs.cancel.mockClear();
      const running = await makeRun("helper", "running");
      const child = await makeRun("subagent", "running", { parentRunId: running.id });
      const queued = await makeRun("helper", "queued");

      expect(await stopBackgroundTask({ prisma, jobs }, actorOf(ana), running.id)).toEqual({
        ok: true,
        stopped: true,
      });
      expect(await stopBackgroundTask({ prisma, jobs }, actorOf(ana), queued.id)).toEqual({
        ok: true,
        stopped: true,
      });

      expect(await statusOf(running.id)).toBe("cancelled");
      expect(await statusOf(child.id)).toBe("cancelled");
      expect(await statusOf(queued.id)).toBe("cancelled");
      expect(jobs.cancel).toHaveBeenCalledWith(`run:${running.id}`);
      expect(jobs.cancel).toHaveBeenCalledWith(`run:${queued.id}`);
    });

    it("answers stopped:false and cancels nothing for anything that is not the caller's active task", async () => {
      jobs.cancel.mockClear();
      const othersTask = await makeRun("helper", "running");
      const primary = await makeRun("user", "running");
      const subagent = await makeRun("subagent", "running", { parentRunId: primary.id });
      const routine = await makeRun("routine", "running");
      const wake = await makeRun("bot_message", "running");
      const finished = await makeRun("helper", "completed");
      const unshared = await prisma.bot.create({
        data: { spaceId, userId: ana, name: "Private", color: "#00C46A", visibility: "space" },
      });
      const bensOnUnshared = await makeRun("helper", "running", {
        userId: ben,
        botId: unshared.id,
        threadId: (
          await prisma.thread.create({ data: { spaceId, userId: ben, memberBotId: unshared.id } })
        ).id,
      });
      await prisma.bot.update({ where: { id: unshared.id }, data: { visibility: "private" } });

      const attempts: Array<[string, Actor, string]> = [
        ["another user", actorOf(ben), othersTask.id],
        ["another space", actorOf(ana, `other-${suffix}`), othersTask.id],
        ["a bot no longer shared", actorOf(ben), bensOnUnshared.id],
        ["a primary run", actorOf(ana), primary.id],
        ["a sync helper", actorOf(ana), subagent.id],
        ["a routine run", actorOf(ana), routine.id],
        ["a wake run", actorOf(ana), wake.id],
        ["a finished task", actorOf(ana), finished.id],
        ["an unknown id", actorOf(ana), "missing-run"],
      ];
      for (const [label, caller, runId] of attempts) {
        expect(await stopBackgroundTask({ prisma, jobs }, caller, runId), label).toEqual({
          ok: true,
          stopped: false,
        });
      }
      for (const run of [othersTask, primary, subagent, routine, wake, bensOnUnshared]) {
        expect(await statusOf(run.id)).toBe("running");
      }
      expect(await statusOf(finished.id)).toBe("completed");
      expect(jobs.cancel).not.toHaveBeenCalled();
    });
  });

  describe("composer Stop", () => {
    it("stops the reply in progress and leaves background tasks, their helpers and their computer alone", async () => {
      const computer = await prisma.computer.create({
        data: {
          spaceId,
          userId: ana,
          scopeKey: `scope-${suffix}`,
          homeKey: `home-${suffix}`,
          kind: "e2b",
        },
      });
      const primary = await makeRun("user", "running");
      // A background task is a child of the run that started it.
      const task = await makeRun("helper", "running", { parentRunId: primary.id });
      // Guards the filter for a state that does not occur today: helpers get no delegation tools.
      const taskChild = await makeRun("subagent", "running", { parentRunId: task.id });
      await prisma.computerExecutionLease.create({
        data: {
          computerId: computer.id,
          botId,
          runId: task.id,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const primaryChild = await makeRun("subagent", "running", { parentRunId: primary.id });
      const entry = await prisma.sessionEntry.create({
        data: {
          id: randomUUID(),
          sessionId: (await prisma.thread.findUniqueOrThrow({ where: { id: threadId } })).sessionId,
          seq: 1_000,
          type: "message.user",
          payload: {},
        },
      });
      await prisma.steeringMessage.create({ data: { botId, userId: ana, messageId: entry.id } });

      const target = { kind: "bot", botId, threadId } as unknown as ThreadTarget;
      await stopThreadRuns(
        { prisma, sandbox: {} as never, events: {} as never },
        actorOf(ana),
        target,
      );

      expect(await statusOf(primary.id)).toBe("cancelled");
      expect(await statusOf(primaryChild.id)).toBe("cancelled");
      expect(await statusOf(task.id)).toBe("running");
      expect(await statusOf(taskChild.id)).toBe("running");
      expect(await prisma.computerExecutionLease.count({ where: { runId: task.id } })).toBe(1);
      expect(await prisma.steeringMessage.count({ where: { botId } })).toBe(0);
    });
  });

  describe("Activity", () => {
    it("lists the person's background tasks by name, and a member sees only their own", async () => {
      const bot = { id: botId, name: "Scout", createdAt: new Date(0) };
      const sharedBot = { id: sharedBotId, name: "Shared", createdAt: new Date(0) };
      const active = await makeRun("helper", "running", { helperName: "Vols Lisbonne" });
      const done = await makeRun("helper", "completed", { helperName: "Hotels" });
      const bens = await makeRun("helper", "running", {
        userId: ben,
        botId: sharedBotId,
        threadId: benThreadId,
        helperName: "Ben's task",
      });

      const mine = await listBotActivity(prisma, actorOf(ana), bot, { botId });
      const titles = new Map(
        mine.items.flatMap((item) =>
          item.kind === "routine_run" ? [[item.run.runId, item.run.helperName]] : [],
        ),
      );
      expect(titles.get(active.id)).toBe("Vols Lisbonne");
      expect(titles.get(done.id)).toBe("Hotels");

      const owner = await listBotActivity(prisma, actorOf(ana), sharedBot, { botId: sharedBotId });
      const member = await listBotActivity(prisma, actorOf(ben), sharedBot, { botId: sharedBotId });
      const ids = (page: typeof owner) =>
        page.items.flatMap((item) => (item.kind === "routine_run" ? [item.run.runId] : []));
      expect(ids(member)).toContain(bens.id);
      expect(ids(owner)).not.toContain(bens.id);
    });

    it("turns a hostile task name into one inert line of at most 60 characters", async () => {
      const bot = { id: botId, name: "Scout", createdAt: new Date(0) };
      const hostile = await makeRun("helper", "running", {
        helperName: `<img src=x onerror=alert(1)>\nSecond line ‮evil ${"x".repeat(100)}`,
      });
      const page = await listBotActivity(prisma, actorOf(ana), bot, { botId });
      const name = page.items.flatMap((item) =>
        item.kind === "routine_run" && item.run.runId === hostile.id ? [item.run.helperName] : [],
      )[0];
      expect(name).toBeTypeOf("string");
      expect(name).not.toMatch(/[\n‮]/);
      expect(name?.length).toBeLessThanOrEqual(60);
      expect(name).toContain("Second line");

      // The placeholder helperCallOf stores for an unnamed call is not a name.
      const unnamed = await makeRun("helper", "running", { helperName: UNNAMED_HELPER });
      const again = await listBotActivity(prisma, actorOf(ana), bot, { botId });
      expect(
        again.items.flatMap((item) =>
          item.kind === "routine_run" && item.run.runId === unnamed.id ? [item.run.helperName] : [],
        )[0],
      ).toBeNull();
    });
  });
});
