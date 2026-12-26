import type { AgentRunRequest, MemoryReadRequest } from "@tangow/adapter-kit";
import { EntryId, SessionId } from "@tangow/contracts";
import {
  appendSessionEntryInTransaction,
  createThreadEvents,
  createThreadMessage,
} from "@tangow/db";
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
    return { subRun, handoff, helperWake, sessionId };
  }

  async function requestOf(run: { id: string }) {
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
      memory: {
        read: async ({ scope, acrossSpaces }: MemoryReadRequest) => ({
          documents:
            scope === "user"
              ? [
                  {
                    path: "MEMORY.md",
                    revision: 1,
                    content: acrossSpaces ? "Short replies" : "Team in Nantes",
                  },
                ]
              : [],
        }),
      },
      events: createThreadEvents(prisma),
      jobs: { enqueue: async () => undefined },
      secrets: [],
    } as unknown as Parameters<typeof createRunExecutor>[0]);
    await executor.continueRun(run.id, "worker-1");
    const [request] = runtimeRun.mock.calls[0]!;
    return request;
  }

  async function toolsOf(run: { id: string }) {
    return (await requestOf(run)).tools.map((tool) => tool.name);
  }

  it.each(["user", "webhook", "steered", "steered follow-up"])(
    "keeps the original %s audience when a helper finishes",
    async (trigger) => {
      const { subRun, helperWake } = await thread();
      const start = await subRun({ trigger: trigger.startsWith("steered") ? "user" : trigger });
      const parent = trigger === "steered follow-up" ? await helperWake(start.id) : start;
      if (trigger.startsWith("steered")) {
        const message = await createThreadMessage(database.prisma, {
          threadId: parent.threadId,
          role: "user",
          blocks: [{ kind: "text", text: "External update" }],
        });
        await database.prisma.steeringMessage.create({
          data: {
            runId: parent.id,
            userId: parent.userId,
            botId: SUB,
            messageId: message.id,
            untrusted: true,
            claimedAt: new Date(),
          },
        });
      }
      const { prompt, tools } = await requestOf(await helperWake(parent.id));
      if (trigger === "user") {
        const remember = tools.find((tool) => tool.name === "remember")!;
        expect(remember.inputSchema.properties).not.toHaveProperty("about");
        expect(prompt).toContain("Short replies");
        expect(prompt).toContain("Team in Nantes");
      } else {
        expect(prompt).not.toMatch(/Short replies|Team in Nantes/);
      }
    },
  );

  it("answers the people when a bot handed the thread to it", async () => {
    const { subRun, handoff } = await thread();
    const run = await subRun({ trigger: "follow_up", sourceMessageId: (await handoff()).id });
    expect(await toolsOf(run)).toContain("message_user");
  });

  it("answers the people when its helpers' wakes trace back to a handoff", async () => {
    const { subRun, handoff, helperWake } = await thread();
    const handedOff = await subRun({ trigger: "follow_up", sourceMessageId: (await handoff()).id });
    const firstWake = await helperWake(handedOff.id);
    expect(await toolsOf(await helperWake(firstWake.id))).toContain("message_user");
  });

  it("reports only to its parent bot when the helper's work was a bot's order", async () => {
    const { subRun, helperWake } = await thread();
    const ordered = await subRun({ trigger: "bot_message" });
    expect(await toolsOf(await helperWake(ordered.id))).not.toContain("message_user");
  });

  it("keeps memory writes blocked when the ninth helper wake cannot trace its origin", async () => {
    const { subRun, helperWake } = await thread();
    let run = await subRun({ trigger: "bot_message" });
    for (let wake = 0; wake < 9; wake++) run = await helperWake(run.id);
    const tools = await toolsOf(run);
    expect(tools).not.toContain("message_user");
    expect(tools).not.toContain("remember");
  });

  it.each([
    ["bot_message", false, false],
    ["bot_message", true, true],
    ["user", false, true],
    ["routine", false, true],
  ] as const)(
    "carries memory access from %s through a helper and its wake (reply: %s)",
    async (trigger, reply, allowed) => {
      const { prisma } = database;
      const { subRun, sessionId } = await thread();
      const peer =
        trigger === "bot_message" &&
        (await prisma.$transaction((tx) =>
          appendSessionEntryInTransaction(tx, {
            type: "bot.message.received",
            sessionId,
            feedBotId: SUB,
            payload: {
              from: { kind: "bot", botId: LEAD, name: "Lead" },
              text: "Choose the first option.",
              intent: "fyi",
              hop: 1,
              exchangeId: EntryId.parse("exchange"),
            },
          }),
        ));
      const parent = await subRun({ trigger, sourceMessageId: peer ? peer.id : undefined });
      if (reply) {
        await createThreadMessage(prisma, {
          threadId: parent.threadId,
          role: "user",
          blocks: [{ kind: "text", text: "Yes, do that." }],
        });
      }
      const helper = await subRun({ trigger: "helper", parentRunId: parent.id });
      const tools = await toolsOf(helper);
      const wake = await prisma.run.findFirstOrThrow({
        where: { threadId: parent.threadId, trigger: "follow_up", sourceMessageId: null },
      });
      expect([tools, await toolsOf(wake)].map((names) => names.includes("remember"))).toEqual([
        allowed,
        allowed,
      ]);
    },
  );
});
