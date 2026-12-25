import type { AgentRunRequest } from "@tangow/adapter-kit";
import { SessionId } from "@tangow/contracts";
import { appendSessionEntryInTransaction, createThreadEvents } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ComputerLifecycleModule from "./computer-lifecycle.js";
import { createRunExecutor } from "./executor.js";
import { PostgresSessionLog } from "./session-log/postgres.js";

vi.mock("./computer-lifecycle.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ComputerLifecycleModule>()),
  acquireComputerExecutionLease: async () => null,
  provisionComputer: async () => ({ id: "computer-1", kind: "docker" }),
}));

const LEAD = "bot-lead";
const SUB = "bot-sub";

/** The real client, with the models the run reads but these tests do not exercise stubbed. */
function withModels<T extends object>(client: T, models: Record<string, unknown>): T {
  return new Proxy(client, {
    get(target, key) {
      if (typeof key === "string" && key in models) return models[key];
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("a sub-bot's follow-up in a thread", () => {
  let database: PgliteDatabase;
  beforeAll(async () => {
    database = await openPgliteDatabase();
    const { prisma } = database;
    await prisma.user.create({ data: { id: "user-1", name: "U", email: "u@tangow.test" } });
    await prisma.organization.create({
      data: { id: "org-1", name: "O", slug: "org-1", createdAt: new Date() },
    });
    await prisma.space.create({ data: { id: "space-1", organizationId: "org-1", name: "S" } });
    await prisma.bot.create({
      data: { id: LEAD, spaceId: "space-1", userId: "user-1", name: "Lead", color: "#000000" },
    });
    await prisma.bot.create({
      data: {
        id: SUB,
        spaceId: "space-1",
        userId: "user-1",
        name: "Sub",
        color: "#00C46A",
        parentBotId: LEAD,
      },
    });
  });
  afterAll(() => database.close());
  beforeEach(() => database.prisma.thread.deleteMany({ where: { spaceId: "space-1" } }));

  async function thread() {
    const { prisma } = database;
    const created = await prisma.thread.create({
      data: { spaceId: "space-1", userId: "user-1", botId: SUB },
    });
    const sessionId = SessionId.parse(created.sessionId);
    const subRun = async (data: {
      trigger: string;
      sourceMessageId?: string;
      parentRunId?: string;
    }) => {
      const task = await prisma.task.create({
        data: {
          spaceId: "space-1",
          botId: SUB,
          threadId: created.id,
          userId: "user-1",
          prompt: "Plan the ski week",
          status: "completed",
        },
      });
      return prisma.run.create({
        data: {
          spaceId: "space-1",
          botId: SUB,
          threadId: created.id,
          taskId: task.id,
          userId: "user-1",
          status: "completed",
          ...data,
        },
      });
    };
    const handoff = () =>
      prisma.$transaction((tx) =>
        appendSessionEntryInTransaction(tx, {
          type: "handoff",
          sessionId,
          botId: LEAD,
          payload: { fromBotId: LEAD, toBotId: SUB, text: "Plan the ski week", hop: 1 },
        }),
      );
    /** A background helper of `parentRunId` reports, which wakes the sub-bot with no source. */
    const helperWake = async (parentRunId: string) => {
      const helper = await subRun({ trigger: "helper", parentRunId });
      await prisma.$transaction((tx) =>
        appendSessionEntryInTransaction(tx, {
          type: "helper.report",
          sessionId,
          botId: SUB,
          payload: { helperId: helper.id, profile: null, status: "completed", report: "Found 3" },
        }),
      );
      return subRun({ trigger: "follow_up" });
    };
    return { subRun, handoff, helperWake };
  }

  async function offersMessageUser(run: { id: string }) {
    const { prisma } = database;
    await prisma.run.update({ where: { id: run.id }, data: { status: "queued" } });
    const runtimeRun = vi.fn(async function* (_request: AgentRunRequest) {
      yield { type: "done" as const, text: "Three options for the ski week." };
    });
    const empty = { findMany: async () => [] };
    const executor = createRunExecutor({
      sessionLog: new PostgresSessionLog(prisma),
      prisma: withModels(prisma, {
        connection: empty,
        taughtSkill: empty,
        agentSecret: empty,
        agentSkill: empty,
        skillSetting: empty,
        botSkill: empty,
        scratchpadItem: empty,
        actionApprovalRule: empty,
        actionAutoReviewPreference: { findUnique: async () => ({ enabled: false }) },
        deploymentSettings: {
          findUnique: async () => ({
            defaultModelProvider: "scripted",
            defaultModelId: "scripted",
          }),
        },
      }),
      decisionProviders: { resolve: async () => null },
      skillLearning: "off",
      secretStore: { load: (ciphertext: string) => ciphertext },
      runtime: { describe: () => ({ capabilities: { scripted: false } }), run: runtimeRun },
      sandbox: { describe: () => ({ capabilities: { graphical: false } }) },
      memory: { read: async () => ({ documents: [] }) },
      memoryProviders: { resolve: async () => null },
      events: createThreadEvents(prisma),
      jobs: { enqueue: async () => undefined },
      secrets: [],
    } as unknown as Parameters<typeof createRunExecutor>[0]);
    await executor.continueRun(run.id, "worker-1");
    const [request] = runtimeRun.mock.calls[0]!;
    return request.tools.some((tool) => tool.name === "message_user");
  }

  it("answers the people when a bot handed the thread to it", async () => {
    const { subRun, handoff } = await thread();
    const run = await subRun({ trigger: "follow_up", sourceMessageId: (await handoff()).id });
    expect(await offersMessageUser(run)).toBe(true);
  });

  it("answers the people when its helpers' wakes trace back to a handoff", async () => {
    const { subRun, handoff, helperWake } = await thread();
    const handedOff = await subRun({ trigger: "follow_up", sourceMessageId: (await handoff()).id });
    const firstWake = await helperWake(handedOff.id);
    expect(await offersMessageUser(await helperWake(firstWake.id))).toBe(true);
  });

  it("reports only to its parent bot when the helper's work was a bot's order", async () => {
    const { subRun, helperWake } = await thread();
    const ordered = await subRun({ trigger: "bot_message" });
    expect(await offersMessageUser(await helperWake(ordered.id))).toBe(false);
  });
});
