import type { AgentRunRequest } from "@tangow/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import type * as ComputerLifecycleModule from "./computer-lifecycle.js";
import { createRunExecutor } from "./executor.js";
import { recordingSessionLog } from "./session-log/recording.test-support.js";

vi.mock("./computer-lifecycle.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ComputerLifecycleModule>()),
  acquireComputerExecutionLease: async () => null,
  provisionComputer: async () => ({ id: "computer-1", kind: "docker" }),
}));

function fixture(runUserId = "user-1", timezones: Record<string, string> = {}) {
  const taskPrompt = "What did Ava decide?";
  const run = {
    id: "run-1",
    botId: "bot-1",
    threadId: "thread-1",
    taskId: "task-1",
    spaceId: "space-1",
    userId: runUserId,
    status: "queued",
    trigger: "user",
    leaseFence: 0,
  };
  const log = recordingSessionLog();
  const prisma = {
    steeringMessage: { findMany: async () => [] },
    sessionEntry: log.sessionEntry,
    $queryRaw: log.queryRaw,
    $transaction: async (work: (tx: unknown) => unknown) => work(prisma),
    run: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => run),
      findUniqueOrThrow: vi.fn(async () => run),
      updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(run, data);
        return { count: 1 };
      }),
    },
    bot: {
      findFirst: vi.fn(async () => ({ visibility: "private" })),
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.botId,
        userId: "user-1",
        visibility: runUserId === "user-1" ? "private" : "space",
        name: "Assistant",
        title: "Assistant",
        description: "Test assistant",
        computerId: "computer-1",
        computer: { id: "computer-1", scope: "dedicated" },
      })),
      findMany: vi.fn(async () => []),
    },
    attempt: {
      count: vi.fn(async () => 0),
      create: vi.fn(async () => ({ id: "attempt-1" })),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    thread: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.threadId,
        groupId: null,
      })),
    },
    task: {
      findUniqueOrThrow: vi.fn(async () => ({ id: run.taskId, prompt: taskPrompt })),
    },
    connection: { findMany: vi.fn(async () => []) },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        timezone: timezones[where.id] ?? null,
        locale: null,
      }),
    },
    spaceMember: { findUnique: async () => ({ modelAuto: false }) },
    spaceModelCategory: { findMany: async () => [] },
    spaceModelPreference: { findFirst: vi.fn(async () => null) },
    userModelCredential: { findFirst: vi.fn(async () => null) },
    deploymentSettings: {
      findUnique: vi.fn(async () => ({
        defaultModelProvider: "scripted",
        defaultModelId: "scripted",
      })),
    },
    taughtSkill: { findMany: vi.fn(async () => []) },
    agentSecret: { findMany: vi.fn(async () => []) },
    agentSkill: { findMany: vi.fn(async () => []) },
    skillSetting: { findMany: vi.fn(async () => []) },
    botSkill: { findMany: vi.fn(async () => []) },
    scratchpadItem: { findMany: vi.fn(async () => []) },
    actionApprovalRule: { findMany: vi.fn(async () => []) },
    actionAutoReviewPreference: { findUnique: vi.fn(async () => ({ enabled: false })) },
    externalEffect: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: "effect-1" })),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  };
  const resolveDecisions = vi.fn(async () => null);
  const runtimeRun = vi.fn(async function* () {
    yield { type: "done" as const, text: "Done" };
  });
  const executor = createRunExecutor({
    sessionLog: log.sessionLog,
    prisma,
    runtime: { describe: () => ({ capabilities: { scripted: false } }), run: runtimeRun },
    sandbox: { describe: () => ({ capabilities: { graphical: false } }) },
    memory: { read: async () => ({ documents: [] }) },
    events: {
      append: vi.fn(async () => undefined),
      pauseRunForInput: vi.fn(async () => true),
      finalizeRun: vi.fn(async () => ({ continuationRunId: null })),
    },
    decisionProviders: { resolve: resolveDecisions },
    jobs: { enqueue: vi.fn(async () => undefined) },
    secrets: [],
  } as unknown as Parameters<typeof createRunExecutor>[0]);
  return {
    resolveDecisions,
    runtimeRun,
    async run() {
      await executor.continueRun(run.id, "worker-1");
      expect(runtimeRun).toHaveBeenCalled();
    },
  };
}

describe("decisions on a shared bot", () => {
  it("skips decisions even for a member who set up the connection", async () => {
    const f = fixture("member-1");

    await f.run();

    expect(f.resolveDecisions).not.toHaveBeenCalled();
    const [request] = f.runtimeRun.mock.calls[0]! as unknown as [AgentRunRequest];
    expect(request.tools.map((tool) => tool.name)).toContain("remember");
  });
});

describe("run clock", () => {
  it("states the present in the time zone of the person the run is for, not the bot owner's", async () => {
    const f = fixture("member-1", { "user-1": "America/New_York", "member-1": "Asia/Tokyo" });

    await f.run();

    const [request] = f.runtimeRun.mock.calls[0]! as unknown as [AgentRunRequest];
    expect(request.prompt).toMatch(
      /^Current date and time: \w+, \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00 \(Asia\/Tokyo, the user's time zone\)\./,
    );
  });
});
