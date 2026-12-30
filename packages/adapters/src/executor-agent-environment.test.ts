import type { AgentRunRequest, CommandRequest, ProcessEvent } from "@tangow/adapter-kit";
import type { RunTrigger } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import { appendSessionEntryInTransaction, createThreadEvents } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type * as ComputerLifecycle from "./computer-lifecycle.js";
import type * as ComputerWorkspace from "./computer-workspace.js";
import { createRunExecutor } from "./executor.js";
import { EncryptedSecretStore } from "./secrets.js";
import { PostgresSessionLog } from "./session-log/postgres.js";
import { workerFixture } from "./worker-fixture.test-support.js";

vi.mock("./computer-lifecycle.js", async (original) => ({
  ...(await original<typeof ComputerLifecycle>()),
  acquireComputerExecutionLease: async () => null,
  provisionComputer: async () => ({ id: "fake-computer", kind: "fake" }),
}));

vi.mock("./computer-workspace.js", async (original) => ({
  ...(await original<typeof ComputerWorkspace>()),
  checkpointRunComputerWorkspace: async () => undefined,
}));

const name = "EXAMPLE_TOKEN";
const value = "example-test-value-for-redaction";
const secretStore = new EncryptedSecretStore("example-test-key");
let database: PgliteDatabase;

beforeAll(async () => {
  database = await openPgliteDatabase();
  const model = { defaultModelProvider: "scripted", defaultModelId: "scripted" };
  await database.prisma.deploymentSettings.upsert({
    where: { id: "default" },
    create: model,
    update: model,
  });
}, 60_000);
afterAll(() => database?.close());

type Options = {
  trigger?: RunTrigger;
  source?: "app" | "channel";
  untrustedPrompt?: boolean;
  editRoutine?: "before-run" | "before-helper" | "before-command";
  unselected?: boolean;
  allBots?: boolean;
  nonMember?: boolean;
  outsideSteering?: "initial" | "in-flight";
  conversation?: "clean" | "outside" | "reset" | "batch" | "report" | "handoff" | "late";
  colleague?: boolean;
  unshare?: boolean;
  helper?:
    | "launch"
    | "member-removed"
    | "bot-removed"
    | "initial-webhook"
    | "live-webhook"
    | "webhook-answer"
    | "user-answer"
    | "woken-answer"
    | "outside-woken-answer"
    | "steered-woken-answer"
    | "unrelated-woken-answer"
    | "cut-woken-answer"
    | "webhook-woken-answer"
    | "woken-message"
    | "report-wake";
};

async function execute(options: Options = {}) {
  const { prisma } = database;
  const owner = workerFixture(prisma);
  const person = options.unshare ? workerFixture(prisma) : owner;
  await owner.seedOwner();
  const spaceId = await owner.seedSpace();
  if (!options.nonMember) await owner.seedMembership(spaceId);
  if (options.unshare) {
    await person.seedOwner();
    const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
    const data = { organizationId, userId: person.userId, role: "member", createdAt: new Date() };
    await prisma.member.create({ data: { ...data, id: person.unique("member") } });
    await prisma.spaceMember.create({
      data: { ...data, id: person.unique("space_member"), spaceId },
    });
  }
  const computer = await person.seedComputer(spaceId, { kind: "fake", scope: "dedicated" });
  const bot = await person.seedBot(spaceId, computer.id);
  if (options.unshare)
    await prisma.bot.update({ where: { id: bot.id }, data: { visibility: "space" } });
  const stored = await secretStore.put(value, owner.context);
  const secret = await prisma.secret.create({
    data: { ...stored, spaceId, userId: owner.userId, kind: "agent-environment" },
  });
  await prisma.agentSecret.create({
    data: {
      spaceId,
      name,
      createdByUserId: owner.userId,
      secretId: secret.id,
      allBots: options.allBots,
      allowedBots:
        options.unselected || options.allBots
          ? undefined
          : { create: { botId: bot.id, selectedByUserId: owner.userId } },
    },
  });
  const trigger = options.trigger ?? "user";
  const routine =
    trigger === "routine" || trigger === "webhook"
      ? await prisma.routine.create({
          data: {
            spaceId,
            botId: bot.id,
            userId: person.userId,
            name: "Test",
            prompt: "Check the file",
            crons: ["0 9 * * *"],
            untrustedPrompt: options.untrustedPrompt ?? false,
          },
        })
      : null;
  const editRoutine = async () => {
    await prisma.routine.update({
      where: { id: routine!.id },
      data: { prompt: "Check another file", untrustedPrompt: !routine!.untrustedPrompt },
    });
  };
  let instructions = "";
  const commands: CommandRequest[] = [];
  const outputs: unknown[] = [];
  let parentId: string | undefined;
  let helperId: string | undefined;
  let senderId: string | undefined;
  let secondHelperId: string | undefined;
  let awaitingAnswer = false;
  const isWokenAnswer = options.helper?.endsWith("woken-answer");
  const isWokenMessage = options.helper === "woken-message";
  const isAnswer =
    isWokenAnswer ||
    isWokenMessage ||
    options.helper === "webhook-answer" ||
    options.helper === "user-answer";
  const runtime = vi.fn(async function* (request: AgentRunRequest) {
    if (request.runId === parentId) {
      if (options.outsideSteering === "in-flight") await claimOutside(request);
      const launch = (callId: string) =>
        request.startHelper!({
          callId,
          name: "Reader",
          task: "Check the file",
          args: {},
          model: request.model,
          modelDecision: {
            mode: "fixed",
            provider: request.model.provider,
            modelId: request.model.id,
          },
        });
      helperId = (await launch("launch-helper")).helperId;
      if (options.helper === "unrelated-woken-answer" || isWokenMessage) {
        secondHelperId = (await launch("launch-other-helper")).helperId;
      }
    } else if (request.runId === senderId) {
      if (isWokenAnswer || isWokenMessage) expect(request.instructions).not.toContain(name);
      if (options.helper === "outside-woken-answer" || options.helper === "steered-woken-answer") {
        const sender = await prisma.run.findUniqueOrThrow({ where: { id: senderId } });
        const pending = options.helper === "outside-woken-answer";
        await appendOutside(sender, pending);
        if (!pending) expect(await request.claimSteering!([])).toHaveLength(1);
      }
      await expect(
        request.executeTool!("helper_message", { helperId, message: "Check again" }, "deliver"),
      ).resolves.toEqual({ ok: true, delivered: awaitingAnswer ? "answered" : "steered" });
    } else if (isAnswer && !senderId) {
      await request.executeTool!("ask_parent", { question: "Which file?" }, "question");
      return;
    } else {
      instructions = request.instructions;
      expect(request.tools.map((tool) => tool.name)).toContain("shell");
      if (options.editRoutine === "before-command") await editRoutine();
      outputs.push(await request.executeTool!("shell", { command: "cat example.txt" }, "one"));
      if (options.conversation === "late") {
        await appendReply(previous!, run.sessionId);
        outputs.push(await request.executeTool!("shell", { command: "cat example.txt" }, "two"));
      }
      if (options.helper === "live-webhook") {
        await deliver("webhook");
        expect(await request.claimSteering!([])).toHaveLength(1);
      } else if (options.outsideSteering === "in-flight" && !options.helper) {
        await claimOutside(request);
      }
      if (
        options.helper === "live-webhook" ||
        (options.outsideSteering === "in-flight" && !options.helper)
      ) {
        outputs.push(await request.executeTool!("shell", { command: "cat example.txt" }, "two"));
      }
    }
    yield { type: "done" as const, text: "Done" };
  });
  const events = createThreadEvents(prisma);
  const executor = createRunExecutor({
    prisma,
    sessionLog: new PostgresSessionLog(prisma),
    runtime: { describe: () => ({ capabilities: { scripted: false } }), run: runtime },
    sandbox: {
      describe: () => ({ capabilities: { graphical: false } }),
      async *execute(_computer: unknown, command: CommandRequest): AsyncIterable<ProcessEvent> {
        commands.push(command);
        yield { type: "stdout", data: `file contents: ${value}` };
        yield { type: "exit", code: 0 };
      },
    },
    skillLearning: "off",
    secretStore,
    memory: { read: async () => ({ documents: [] }) },
    jobs: { enqueue: async () => undefined },
    events,
    secrets: [],
  } as unknown as Parameters<typeof createRunExecutor>[0]);

  const makeRun = async (runTrigger = trigger, target = bot, requester = person) => {
    const seeded = await requester.seedRun(target, { status: "queued" });
    const authorId = requester === person ? undefined : requester.userId;
    const source =
      options.source && (await appendMessage(seeded.sessionId, options.source, authorId));
    return prisma.run.update({
      where: { id: seeded.id },
      data: {
        trigger: runTrigger,
        requireToolApproval: false,
        routineId: routine?.id,
        routinePromptTrusted: runTrigger === "routine" && routine?.untrustedPrompt === false,
        sourceMessageId: source ? source.id : undefined,
      },
    });
  };
  const appendMessage = (sessionId: string, source: "app" | "channel", authorId?: string) =>
    prisma.$transaction((tx) =>
      appendSessionEntryInTransaction(tx, {
        type: "user.message",
        sessionId: SessionId.parse(sessionId),
        botId: bot.id,
        payload: { source, authorId, blocks: [{ kind: "text", text: "Check the file" }] },
      }),
    );
  const appendReply = (author: { id: string; botId: string }, sessionId: string) =>
    prisma.$transaction((tx) =>
      appendSessionEntryInTransaction(tx, {
        type: "assistant.text",
        sessionId: SessionId.parse(sessionId),
        botId: author.botId,
        runId: author.id,
        payload: { blocks: [{ kind: "text", text: "File checked" }] },
      }),
    );
  const appendOutside = async (target: { id: string; sessionId: string }, pending = false) => {
    const message = await appendMessage(target.sessionId, "channel");
    await prisma.steeringMessage.create({
      data: {
        runId: pending ? null : target.id,
        botId: bot.id,
        userId: person.userId,
        messageId: message.id,
        untrusted: true,
      },
    });
    return message;
  };

  const claimOutside = async (request: AgentRunRequest) => {
    const queued = await appendOutside(run);
    expect(await request.claimSteering!([])).toEqual([
      expect.objectContaining({ messageId: queued.id }),
    ]);
  };
  const deliver = async (senderTrigger: "user" | "webhook") => {
    senderId = (await makeRun(senderTrigger)).id;
    await continueTo(senderId, "completed");
  };
  async function continueTo(id: string, status: "completed" | "waiting_input") {
    await executor.continueRun(id, "worker");
    const outcome = await prisma.run.findUniqueOrThrow({ where: { id } });
    expect(outcome.status, outcome.error ?? undefined).toBe(status);
  }

  const turn = options.conversation;
  const target = { ...bot };
  const other = turn === "handoff" ? await person.seedBot(spaceId, computer.id) : null;
  const colleague = options.colleague ? workerFixture(prisma) : null;
  await colleague?.seedOwner();
  if (other || colleague) {
    const group = await prisma.chatGroup.create({
      data: {
        spaceId,
        userId: person.userId,
        name: "Test group",
        members: { create: [bot, ...(other ? [other] : [])].map(({ id: botId }) => ({ botId })) },
      },
    });
    if (colleague) {
      await prisma.chatGroupPerson.createMany({
        data: [person.userId, colleague.userId].map((userId) => ({ groupId: group.id, userId })),
      });
    }
    const thread = await prisma.thread.create({
      data: { spaceId, userId: person.userId, groupId: group.id },
    });
    target.threadId = thread.id;
  }
  const prior = turn && (await makeRun("user", target, colleague ?? person));
  const outside = turn && turn !== "clean" && turn !== "handoff";
  if (prior && outside) await appendMessage(prior.sessionId, "channel");
  const previous = turn === "batch" ? await makeRun("follow_up", target) : prior || null;
  let run = await makeRun(trigger, target);
  if (previous && turn !== "late") {
    if (turn === "report") {
      const helper = await makeRun("helper", target);
      await prisma.run.update({ where: { id: helper.id }, data: { parentRunId: previous.id } });
      await prisma.$transaction((tx) =>
        appendSessionEntryInTransaction(tx, {
          type: "helper.report",
          sessionId: SessionId.parse(run.sessionId),
          botId: helper.botId,
          payload: { helperId: helper.id, profile: null, status: "completed", report: "Done" },
        }),
      );
    } else if (other) {
      const handoff = await prisma.$transaction((tx) =>
        appendSessionEntryInTransaction(tx, {
          type: "handoff",
          sessionId: SessionId.parse(run.sessionId),
          botId: previous.botId,
          runId: previous.id,
          payload: { fromBotId: previous.botId, toBotId: other.id, text: "Check the file", hop: 1 },
        }),
      );
      const receiver = await makeRun("follow_up", { ...other, threadId: target.threadId });
      await prisma.run.update({
        where: { id: receiver.id },
        data: { sourceMessageId: handoff.id },
      });
      await appendReply(receiver, run.sessionId);
    } else {
      await appendReply(previous, run.sessionId);
    }
    if (turn === "reset") {
      const source = await appendMessage(run.sessionId, "app");
      run = await prisma.run.update({
        where: { id: run.id },
        data: { sourceMessageId: source.id },
      });
    }
  }
  if (options.editRoutine === "before-run") await editRoutine();
  if (options.outsideSteering === "initial") await appendOutside(run);
  if (options.unshare) {
    await executor.continueRun(run.id, "worker");
    expect(commands[0]?.env).toEqual({ [name]: value });
    commands.length = 0;
    outputs.length = 0;
    run = await makeRun();
    await prisma.bot.update({ where: { id: bot.id }, data: { visibility: "private" } });
  }
  if (options.helper) {
    parentId = run.id;
    await continueTo(parentId, "completed");
    if (!helperId) throw new Error("The parent did not launch a helper");
    if (options.editRoutine === "before-helper") await editRoutine();
    if (options.helper === "member-removed") {
      await prisma.spaceMember.delete({
        where: { spaceId_userId: { spaceId, userId: person.userId } },
      });
    }
    if (options.helper === "bot-removed") {
      await prisma.agentSecretBot.deleteMany({ where: { botId: bot.id } });
    }
    if (options.helper === "initial-webhook" || options.helper === "cut-woken-answer") {
      await deliver("webhook");
      senderId = undefined;
    }
    if (isAnswer) {
      await continueTo(helperId, "waiting_input");
      awaitingAnswer = !isWokenMessage;
      if (isWokenAnswer || isWokenMessage) {
        const woken = await prisma.run.findFirstOrThrow({
          where: {
            threadId: bot.threadId,
            trigger: "follow_up",
            status: "queued",
            sourceMessageId: null,
          },
          select: { id: true },
        });
        if (secondHelperId) {
          helperId = secondHelperId;
          if (!isWokenMessage) await continueTo(helperId, "waiting_input");
        }
        senderId = woken.id;
        await continueTo(senderId, "completed");
      } else {
        await deliver(options.helper === "user-answer" ? "user" : "webhook");
      }
    }
    await continueTo(helperId, "completed");
    if (options.helper === "report-wake") {
      expect(commands[0]?.env).toEqual({ [name]: value });
      commands.length = 0;
      outputs.length = 0;
      const followUp = await prisma.run.findFirstOrThrow({
        where: {
          threadId: bot.threadId,
          trigger: "follow_up",
          status: "queued",
          sourceMessageId: null,
        },
        select: { id: true },
      });
      await continueTo(followUp.id, "completed");
    }
  } else {
    await continueTo(run.id, "completed");
  }
  return { instructions, commands, outputs };
}

const cases: Array<[string, Options, boolean]> = [
  ["a direct request", {}, true],
  ["a secret set to all bots", { allBots: true }, true],
  ["a reaction", { trigger: "reaction" }, true],
  ["a skill", { trigger: "skill" }, true],
  ["an in-app follow-up", { trigger: "follow_up", source: "app" }, true],
  ["a trusted routine", { trigger: "routine" }, true],
  [
    "a reply with in-app context",
    { trigger: "follow_up", source: "app", conversation: "clean" },
    true,
  ],
  [
    "a reply with outside context",
    { trigger: "follow_up", source: "app", conversation: "outside" },
    false,
  ],
  [
    "a new request after the reply",
    { trigger: "follow_up", source: "app", conversation: "reset" },
    true,
  ],
  [
    "a reply to a mixed batch",
    { trigger: "follow_up", source: "app", conversation: "batch" },
    false,
  ],
  [
    "a helper report with outside context",
    { trigger: "follow_up", source: "app", conversation: "report" },
    false,
  ],
  [
    "a group handoff and reply",
    { trigger: "follow_up", source: "app", conversation: "handoff" },
    true,
  ],
  [
    "a reply to a colleague in the app",
    { trigger: "follow_up", source: "app", conversation: "clean", colleague: true },
    true,
  ],
  [
    "a reply to a colleague with outside context",
    { trigger: "follow_up", source: "app", conversation: "outside", colleague: true },
    false,
  ],
  ["an untrusted routine", { trigger: "routine", untrustedPrompt: true }, false],
  [
    "a queued MCP routine edited by its owner",
    { trigger: "routine", untrustedPrompt: true, editRoutine: "before-run" },
    false,
  ],
  [
    "a queued owner routine edited through MCP",
    { trigger: "routine", editRoutine: "before-run" },
    false,
  ],
  [
    "a helper of a queued MCP routine edited by its owner",
    { trigger: "routine", untrustedPrompt: true, editRoutine: "before-run", helper: "launch" },
    false,
  ],
  [
    "a helper of an owner routine edited through MCP after launch",
    { trigger: "routine", editRoutine: "before-helper", helper: "launch" },
    false,
  ],
  ["a helper of a trusted routine", { trigger: "routine", helper: "launch" }, true],
  ["a webhook", { trigger: "webhook" }, false],
  ["external messaging", { trigger: "messaging", source: "channel" }, false],
  ["an external follow-up", { trigger: "follow_up", source: "channel" }, false],
  [
    "a follow-up with outside steering already present",
    {
      trigger: "follow_up",
      source: "app",
      outsideSteering: "initial",
    },
    false,
  ],
  ["a background helper without a recorded grant", { trigger: "helper" }, false],
  ["a helper launched by a user", { helper: "launch" }, true],
  ["a helper launched by a webhook", { trigger: "webhook", helper: "launch" }, false],
  [
    "a helper launched after outside steering",
    { helper: "launch", outsideSteering: "in-flight" },
    false,
  ],
  ["a helper after the person leaves the space", { helper: "member-removed" }, false],
  ["a helper after its bot is deselected", { helper: "bot-removed" }, false],
  ["a helper with a webhook message before startup", { helper: "initial-webhook" }, false],
  ["a helper after a webhook answers its question", { helper: "webhook-answer" }, false],
  [
    "a helper after its woken parent answers in a clean thread",
    { helper: "woken-answer", source: "app" },
    true,
  ],
  [
    "a helper after its woken parent answers following outside input",
    { helper: "outside-woken-answer", source: "app" },
    false,
  ],
  ["a helper after a user-started run answers its question", { helper: "user-answer" }, true],
  [
    "a helper after its woken parent answers following claimed steering",
    { helper: "steered-woken-answer", source: "app" },
    false,
  ],
  [
    "a helper whose unrelated question did not wake the answering parent",
    { helper: "unrelated-woken-answer", source: "app" },
    false,
  ],
  [
    "a helper messaged by a parent woken for another helper's question",
    { helper: "woken-message", source: "app" },
    false,
  ],
  [
    "a previously cut off helper after the woken parent answers",
    { helper: "cut-woken-answer", source: "app" },
    false,
  ],
  [
    "a webhook's helper after the woken parent answers",
    { helper: "webhook-woken-answer", trigger: "webhook" },
    false,
  ],
  ["the parent woken by an authorized helper report", { helper: "report-wake" }, false],
  ["a direct request with outside steering already present", { outsideSteering: "initial" }, false],
  ["a bot message", { trigger: "bot_message" }, false],
  ["a spawned run", { trigger: "spawn" }, false],
  ["a bot outside the selection", { unselected: true }, false],
  ["a person outside the space", { nonMember: true }, false],
  ["a bot no longer shared with the selector", { unshare: true }, false],
];

it.each(cases)(
  "%s gets shell credentials only when authorized and always masks them",
  async (_, options, allowed) => {
    const { instructions, commands, outputs } = await execute(options);
    expect(commands).toHaveLength(1);
    expect(commands[0]?.env).toEqual(allowed ? { [name]: value } : undefined);
    expect(instructions.includes(name)).toBe(allowed);
    expect(instructions).not.toContain(value);
    expect(outputs).toEqual([{ stdout: "file contents: [redacted]", stderr: "", code: 0 }]);
  },
);

it("cuts off shell credentials after an outside message steers a run and keeps masking their values", async () => {
  const { instructions, commands, outputs } = await execute({ outsideSteering: "in-flight" });
  expect(instructions).toContain(name);
  expect(commands.map(({ env }) => env)).toEqual([{ [name]: value }, undefined]);
  expect(outputs).toEqual([
    { stdout: "file contents: [redacted]", stderr: "", code: 0 },
    { stdout: "file contents: [redacted]", stderr: "", code: 0 },
  ]);
});

it("cuts off a running helper after it receives a message from a webhook run", async () => {
  const { instructions, commands, outputs } = await execute({ helper: "live-webhook" });
  expect(instructions).toContain(name);
  expect(commands.map(({ env }) => env)).toEqual([{ [name]: value }, undefined]);
  expect(outputs).toEqual([
    { stdout: "file contents: [redacted]", stderr: "", code: 0 },
    { stdout: "file contents: [redacted]", stderr: "", code: 0 },
  ]);
});

it("stops supplying environment secrets after an in-flight routine edit through MCP", async () => {
  const { instructions, commands } = await execute({
    trigger: "routine",
    editRoutine: "before-command",
  });
  expect(instructions).toContain(name);
  expect(commands).toHaveLength(1);
  expect(commands[0]?.env ?? {}).toEqual({});
});

it("rechecks a trusted routine's shell credentials when the conversation changes", async () => {
  const { instructions, commands } = await execute({ trigger: "routine", conversation: "late" });
  expect(instructions).toContain(name);
  expect(commands.map(({ env }) => env)).toEqual([{ [name]: value }, undefined]);
});
