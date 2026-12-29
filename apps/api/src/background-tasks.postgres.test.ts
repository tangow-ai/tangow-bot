import { randomUUID } from "node:crypto";
import type { Actor } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import {
  appendBackgroundTasksInTransaction,
  clearThread,
  createDb,
  UNNAMED_HELPER,
} from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listBotActivity } from "./bot-activity.js";
import { stopBackgroundTask } from "./runs.js";
import type { ThreadTarget } from "./thread-target.js";
import { stopThreadRuns, threadSnapshot } from "./thread-target.js";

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
  const events = { notify: vi.fn(async (_threadId: string, _seq: number) => {}) };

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

      expect(await stopBackgroundTask({ prisma, jobs, events }, actorOf(ana), running.id)).toEqual({
        ok: true,
        stopped: true,
      });
      expect(await stopBackgroundTask({ prisma, jobs, events }, actorOf(ana), queued.id)).toEqual({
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
        expect(await stopBackgroundTask({ prisma, jobs, events }, caller, runId), label).toEqual({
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

  describe("thread.background_tasks", () => {
    let listThreadId: string;
    let listBotId: string;
    let groupThreadId: string;
    const listEvents = (id: string) =>
      prisma.event.findMany({
        where: { threadId: id, type: "thread.background_tasks" },
        orderBy: { seq: "asc" },
      });
    const listed = async (id: string) =>
      (await listEvents(id)).flatMap((event) =>
        (event.payload as { backgroundTasks: Array<{ runId: string }> }).backgroundTasks.map(
          (task) => task.runId,
        ),
      );
    const announce = (id: string) =>
      prisma.$transaction((tx) => appendBackgroundTasksInTransaction(tx, id));
    const snapshotOf = (
      bot: { id: string; userId: string; thread?: { userId: string } },
      id: string,
    ) =>
      threadSnapshot(
        {
          prisma,
          sessionLog: { readPage: async () => [], readAround: async () => [] },
        },
        {
          kind: "bot",
          botId: bot.id,
          threadId: id,
          bot: { ...bot, name: "Bot", computer: null },
        } as never,
      );

    beforeAll(async () => {
      const bot = await prisma.bot.create({
        data: { spaceId, userId: ana, name: "Lister", color: "#00C46A" },
      });
      listBotId = bot.id;
      listThreadId = (await prisma.thread.create({ data: { spaceId, userId: ana, botId: bot.id } }))
        .id;
      const group = await prisma.chatGroup.create({
        data: { spaceId, userId: ana, name: "Crew" },
      });
      groupThreadId = (
        await prisma.thread.create({ data: { spaceId, userId: ana, groupId: group.id } })
      ).id;
    });

    const launch = async (name: string | null, threadOver = listThreadId, parent?: string) => {
      const owner = threadOver === benThreadId ? ben : ana;
      const bot = threadOver === benThreadId ? sharedBotId : listBotId;
      const parentRun =
        parent ??
        (await makeRun("user", "completed", { botId: bot, threadId: threadOver, userId: owner }))
          .id;
      const task = await makeRun("helper", "running", {
        botId: bot,
        threadId: threadOver,
        userId: owner,
        parentRunId: parentRun,
        ...(name === null ? {} : { helperName: name }),
      });
      await announce(threadOver);
      return { task, parentRun };
    };

    it("lists a thread's running tasks oldest first with their label and parent, and keeps one event", async () => {
      expect(
        (await snapshotOf({ id: listBotId, userId: ana }, listThreadId)).backgroundTasks,
      ).toEqual([]);
      const first = await launch("Vols Lisbonne");
      const second = await launch(UNNAMED_HELPER);
      // Neither a sync helper, a finished task nor a queued-then-cancelled one is running.
      await makeRun("subagent", "running", {
        botId: listBotId,
        threadId: listThreadId,
        parentRunId: first.parentRun,
      });
      await makeRun("helper", "completed", {
        botId: listBotId,
        threadId: listThreadId,
        parentRunId: first.parentRun,
      });

      const tasks = (await snapshotOf({ id: listBotId, userId: ana }, listThreadId))
        .backgroundTasks;
      expect(tasks).toEqual([
        {
          runId: first.task.id,
          label: "Vols Lisbonne",
          createdAt: first.task.createdAt.toISOString(),
          parentRunId: first.parentRun,
        },
        {
          runId: second.task.id,
          label: "Find flights to Lisbon",
          createdAt: second.task.createdAt.toISOString(),
          parentRunId: second.parentRun,
        },
      ]);
      expect(await listed(listThreadId)).toEqual([first.task.id, second.task.id]);
      expect(await listEvents(listThreadId)).toHaveLength(1);
      expect((await listEvents(listThreadId))[0]?.runId).toBeNull();
    });

    it("tells a stop, with the list that remains, and leaves no run event, unread mark or second row", async () => {
      const keep = await launch("Hôtels");
      const gone = await launch("Trains");
      events.notify.mockClear();

      await stopBackgroundTask({ prisma, jobs, events }, actorOf(ana), gone.task.id);

      expect(await statusOf(gone.task.id)).toBe("cancelled");
      expect(await listed(listThreadId)).toContain(keep.task.id);
      expect(await listed(listThreadId)).not.toContain(gone.task.id);
      const [row] = await listEvents(listThreadId);
      expect(await listEvents(listThreadId)).toHaveLength(1);
      expect(events.notify).toHaveBeenCalledWith(listThreadId, row?.seq);
      expect(
        await prisma.event.count({
          where: {
            threadId: listThreadId,
            type: { in: ["run.completed", "run.failed", "run.started"] },
          },
        }),
      ).toBe(0);
      expect((await prisma.thread.findUniqueOrThrow({ where: { id: listThreadId } })).unread).toBe(
        false,
      );
    });

    it("writes the label through the same cleaning as Activity", async () => {
      const hostile = await launch("**x** <b>y</b>\n\u202eevil\u200bname");
      const tasks = (await snapshotOf({ id: listBotId, userId: ana }, listThreadId))
        .backgroundTasks;
      const [row] = await listEvents(listThreadId);
      const inEvent =
        (row?.payload as { backgroundTasks?: Array<{ runId: string; label: string }> } | undefined)
          ?.backgroundTasks ?? [];
      expect(inEvent.find((task) => task.runId === hostile.task.id)?.label).toBe(
        "**x** <b>y</b> evilname",
      );
      expect(tasks?.find((task) => task.runId === hostile.task.id)?.label).toBe(
        "**x** <b>y</b> evilname",
      );
    });

    it("caps the list at 20 tasks, oldest first", async () => {
      for (let n = 0; n < 22; n += 1) await launch(`t${n}`);
      const tasks = (await snapshotOf({ id: listBotId, userId: ana }, listThreadId))
        .backgroundTasks;
      expect(tasks).toHaveLength(20);
      expect(await listed(listThreadId)).toHaveLength(20);
    });

    it("tells that clearing the thread emptied the list", async () => {
      events.notify.mockClear();
      await clearThread(
        prisma,
        { spaceId, threadId: listThreadId, botId: listBotId, userId: ana },
        { publish: async () => {} } as never,
      );
      expect(
        await prisma.run.count({
          where: {
            threadId: listThreadId,
            trigger: "helper",
            status: { in: ["queued", "running"] },
          },
        }),
      ).toBe(0);
      const rows = await listEvents(listThreadId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.payload).toEqual({ backgroundTasks: [] });
      expect(
        (await snapshotOf({ id: listBotId, userId: ana }, listThreadId)).backgroundTasks,
      ).toEqual([]);
    });

    it("keeps a member's list, event and snapshot apart from the owner's", async () => {
      const bens = await launch("Ben's task", benThreadId);
      const anaOnShared = await prisma.thread.create({
        data: { spaceId, userId: ana, memberBotId: sharedBotId },
      });
      const owners = await launch("Ana on shared", anaOnShared.id);

      expect(await listed(benThreadId)).toEqual([bens.task.id]);
      expect(await listed(anaOnShared.id)).toEqual([owners.task.id]);
      const asBen = await snapshotOf(
        { id: sharedBotId, userId: ana, thread: { userId: ben } },
        benThreadId,
      );
      expect(asBen.backgroundTasks?.map((task) => task.runId)).toEqual([bens.task.id]);
      expect(await listed(listThreadId)).not.toContain(bens.task.id);
    });

    it("writes no event and no list for a group thread", async () => {
      const task = await makeRun("helper", "running", {
        botId: listBotId,
        threadId: groupThreadId,
      });
      expect(await announce(groupThreadId)).toBeNull();
      await stopBackgroundTask({ prisma, jobs, events }, actorOf(ana), task.id);
      expect(await listEvents(groupThreadId)).toHaveLength(0);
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
        { prisma, sandbox: {} as never, events: { ...events, append: vi.fn() } },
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
    it("lists a run once when it finishes between the active and finished reads", async () => {
      const live = await makeRun("user", "running");
      const db = prisma.$extends({
        query: {
          run: {
            async findMany({ args, query }) {
              const rows = await query(args);
              if (rows.some((row) => row.id === live.id && row.status === "running")) {
                await prisma.run.update({
                  where: { id: live.id },
                  data: { status: "completed", completedAt: new Date() },
                });
              }
              return rows;
            },
          },
        },
      });
      const page = await listBotActivity(
        db as PrismaClient,
        actorOf(ana),
        { id: botId, name: "Scout", createdAt: new Date(0) },
        { botId },
      );
      expect(
        page.items.filter((item) => item.kind === "routine_run" && item.run.runId === live.id),
      ).toHaveLength(1);
    });

    it("lists standalone runs once across legacy modes and hides wakes and nested subagents", async () => {
      const bot = { id: botId, name: "Scout", createdAt: new Date(0) };
      const chat = await makeRun("user", "completed");
      const routine = await makeRun("routine", "completed");
      const wake = await makeRun("routine", "completed");
      const internal = await prisma.routine.create({
        data: {
          spaceId,
          userId: ana,
          botId,
          name: "Wake",
          internal: "followup",
          prompt: "",
          crons: [],
        },
      });
      await prisma.run.update({ where: { id: wake.id }, data: { routineId: internal.id } });
      const liveWake = await makeRun("routine", "running");
      await prisma.run.update({ where: { id: liveWake.id }, data: { routineId: internal.id } });
      const task = await makeRun("helper", "running", { parentRunId: wake.id });
      const parents = [chat, routine, wake, liveWake, task];
      const children = await Promise.all(
        parents.map((parent) => makeRun("subagent", "completed", { parentRunId: parent.id })),
      );
      const seeded = new Set([...parents, ...children].map((run) => run.id));
      for (const allRuns of [undefined, false, true]) {
        const page = await listBotActivity(prisma, actorOf(ana), bot, {
          botId,
          allRuns,
          limit: 50,
        });
        const ids = page.items.flatMap((item) =>
          item.kind === "routine_run" && seeded.has(item.run.runId) ? [item.run.runId] : [],
        );
        expect(page.items).not.toContainEqual(
          expect.objectContaining({ kind: "routine_created", routineId: internal.id }),
        );
        expect(ids.sort()).toEqual([chat.id, routine.id, task.id].sort());
      }
    });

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

      const otherSpace = await prisma.space.create({
        data: { id: randomUUID(), organizationId, name: "Other", createdByUserId: ana },
      });
      const elsewhere = await makeRun("user", "running");
      await prisma.run.update({ where: { id: elsewhere.id }, data: { spaceId: otherSpace.id } });
      const mine = await listBotActivity(prisma, actorOf(ana), bot, { botId });
      const titles = new Map(
        mine.items.flatMap((item) =>
          item.kind === "routine_run" ? [[item.run.runId, item.run.helperName]] : [],
        ),
      );
      expect(titles.has(elsewhere.id)).toBe(false);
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
