import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import type { ConnectorProvider } from "@tangow/adapter-kit";
import {
  CapturingNotificationProvider,
  ClaudeCodeLogins,
  claudeProfile,
  FakeDecisionProvider,
  SIGN_IN_REQUIRED,
  TraceExporter,
} from "@tangow/adapters";
import type { WorkerTrace } from "@tangow/adapters/runtime-worker";
import { expect, it, onTestFinished, vi } from "vitest";
import { acmeApp } from "./draft-app.test-support.js";
import { latestCard } from "./index.js";
import { startWorkerRun } from "./worker-run-fixture.js";

/** The text of each user turn the Claude CLIs were sent, in order. */
const cliInputs = vi.hoisted((): string[] => []);
/** Called when a Claude CLI is told that no more turns follow. */
const inputEnded = vi.hoisted(() => vi.fn());
/** What a user turn waits for before it is written to a Claude CLI. */
const beforeWrite = vi.hoisted(() => vi.fn<() => Promise<void> | undefined>());

vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const { fileURLToPath } = await import("node:url");
  const stub = fileURLToPath(new URL("./claude-cli.test-support.mjs", import.meta.url));
  return {
    ...real,
    spawn: (file: string, args: string[], options: import("node:child_process").SpawnOptions) => {
      if (!file.endsWith("claude.exe")) return real.spawn(file, args, options);
      const child = real.spawn(process.execPath, [stub, ...args], {
        ...options,
        stdio: ["pipe", "pipe", "inherit"],
      });
      if (args[0] !== "auth") {
        const write = child.stdin.write.bind(child.stdin);
        child.stdin.write = ((line: string, written: () => void) => {
          cliInputs.push(JSON.parse(line).message.content[0].text);
          const wait = beforeWrite();
          if (!wait) return write(line, written);
          void wait.then(() => write(line, written));
          return false;
        }) as typeof child.stdin.write;
        child.stdin.once("finish", inputEnded);
      }
      return child;
    },
  };
});

async function fixture() {
  const dataDir = await mkdtemp(path.join(tmpdir(), "claude-test-"));
  const login = new ClaudeCodeLogins(dataDir);
  onTestFinished(async () => {
    login.abortAll();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { login, dataDir };
}

async function signIn(login: ClaudeCodeLogins, userId: string) {
  const pending = await login.auth(userId, { action: "begin" });
  if (pending.status !== "pending") throw new Error("Missing CLI authorization link");
  const { loginId } = pending;
  const submit = { action: "submit", loginId, code: "example#state" } as const;
  await expect(login.auth("another-user", submit)).rejects.toThrow();
  expect(await login.auth(userId, submit)).toEqual({ status: "connected" });
}

it("removes the profile folder of an abandoned first login so a saved key still works", async () => {
  const { login, dataDir } = await fixture();
  const pending = await login.auth("member", { action: "begin" });
  if (pending.status !== "pending") throw new Error("Missing CLI authorization link");
  const folder = path.join(dataDir, "claude-code");
  expect((await stat(folder)).isDirectory()).toBe(true);
  await login.auth("member", { action: "cancel", loginId: pending.loginId });
  await vi.waitFor(async () => expect(await readdir(folder)).toEqual([]));
});

/** A value the bot must never see. */
const SECRET = "fixture-secret-value";

async function startClaudeRun(
  override = false,
  withKey = false,
  trace?: WorkerTrace,
  tools?: ConnectorProvider,
) {
  const { login, dataDir } = await fixture();
  const fast = {
    type: "choice" as const,
    choice: "fast",
    confidence: 1,
    probabilities: { fast: 1 },
  };
  const routed = { answers: { category: fast } };
  const decision = new FakeDecisionProvider({ script: [routed, routed] });
  const resolve = vi.fn(async (): Promise<FakeDecisionProvider | null> => decision);
  const notifications = new CapturingNotificationProvider();
  const run = await startWorkerRun({
    dataDir,
    steps: [],
    secrets: [SECRET],
    decisionProviders: { resolve },
    notifications,
    trace,
    tools,
    catalogModel: withKey
      ? { provider: "anthropic", id: "claude-haiku-4-5", apiKey: "sk-ant-test-member" }
      : undefined,
  });
  onTestFinished(() => run.close());
  await run.prisma.bot.update({
    where: { id: run.bot.id },
    data: override
      ? { modelProvider: "claude-code", modelId: "opus" }
      : { modelProvider: null, modelId: null },
  });
  if (!override)
    await run.prisma.spaceMember.update({
      where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
      data: { agentHarness: "claude-code", modelAuto: true },
    });
  await signIn(login, run.userId);
  return { ...run, login, decision, resolve, dataDir, notifications };
}

it("isolates the CLI account and fails closed after logout even with a configured model", async () => {
  const run = await startClaudeRun();
  expect(await run.login.auth("another-user", { action: "status" })).toEqual({
    status: "disconnected",
  });
  await run.login.auth(run.userId, { action: "logout" });
  const runId = await run.send("Check this.");
  await run.continueRun(runId);
  expect((await run.prisma.run.findUniqueOrThrow({ where: { id: runId } })).error).toContain(
    SIGN_IN_REQUIRED,
  );
  expect(run.decision.calls).toHaveLength(0);
  run.model.assertComplete();
});

it("stops when the subscription expires instead of billing a saved key", async () => {
  const run = await startClaudeRun(true, true);
  const home = await claudeProfile(run.dataDir, run.userId);
  await rm(path.join(home!, "signed-in"));
  const runId = await run.send("Check with a helper.");
  await run.continueRun(runId);
  expect(await run.prisma.run.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
    status: "failed",
    error: expect.stringContaining(SIGN_IN_REQUIRED),
  });
});

it("fails the run when Claude reports an error instead of waiting for more messages", async () => {
  const run = await startClaudeRun();
  const runId = await run.send("Reach the usage limit.");
  await run.continueRun(runId);
  expect(await run.prisma.run.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Claude Code could not complete the run."),
  });
});

it.each([
  ["disconnected", "requires a Decision Model"],
  ["unavailable", "choose a model manually"],
])("stops Claude Auto when the Decision Model is %s", async (state, message) => {
  const run = await startClaudeRun();
  if (state === "disconnected") run.resolve.mockResolvedValue(null);
  else run.decision.decideError = new Error("unavailable");
  const runId = await run.send("Pick a city.");
  await run.continueRun(runId);
  expect(await run.prisma.run.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
    status: "failed",
    error: expect.stringContaining(message),
  });
  run.model.assertComplete();
});

const photo = {
  name: "wall.png",
  mimeType: "image/png" as const,
  bytes: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

const saidIn = async (run: Awaited<ReturnType<typeof startClaudeRun>>, runId: string) =>
  (await run.runEntries(runId)).flatMap((e) =>
    e.type === "assistant.text" && e.payload.toPerson
      ? e.payload.blocks.flatMap((block) => (block.kind === "text" ? [block.text] : []))
      : [],
  );

/** An app with a `look_up` that runs `during`, and a `publish_note`. */
function notesApp(during?: () => Promise<unknown>) {
  const published: unknown[] = [];
  const tool = (name: string) => ({
    name,
    description: name,
    inputSchema: { type: "object", properties: { title: { type: "string" } } },
    route: { connectorId: "notes", resourceId: "notes-server", toolName: name },
  });
  const connector: ConnectorProvider = {
    describe: () => ({
      id: "notes",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { discover: true, oauth: false, secretsBrokered: true },
    }),
    discoverTools: async () => [tool("publish_note"), ...(during ? [tool("look_up")] : [])],
    async *execute(call) {
      if (call.route?.toolName === "look_up") {
        await during?.();
        yield { type: "result", data: { found: true } };
        return;
      }
      published.push(call.args);
      yield { type: "result", data: { published: call.args.title } };
    },
  };
  return { published, connector };
}

it.each([
  ["at once", false],
  ["after a failed claim", true],
])(
  "gives Claude a message sent during two parallel calls once, as a user turn with its photo (%s)",
  async (_, fails) => {
    let sent: Promise<string> | undefined;
    const app = notesApp(() => (sent ??= send()));
    const run = await startClaudeRun(false, false, undefined, app.connector);
    const send = () => {
      if (fails) vi.spyOn(run.events, "claimSteering").mockRejectedValueOnce(new Error("Busy"));
      return run.send(`Include the train. The code is ${SECRET}.`, photo);
    };
    const runId = await run.send("Look up the itinerary.");
    const started = cliInputs.length;
    await run.continueRun(runId);
    const [prompt, ...turns] = cliInputs.slice(started);
    expect(prompt).not.toContain("Include the train.");
    expect(turns).toEqual([expect.stringContaining("Include the train. The code is")]);
    expect(turns[0]).not.toContain(SECRET);
    expect(await saidIn(run, runId)).toEqual(["Train asked 1 time, photos seen: 1."]);
  },
);

it("returns a tool result to Claude only once the photo sent meanwhile is written", async () => {
  const written = Promise.withResolvers<void>();
  const held = vi.fn(() => written.promise);
  const lookUp = vi.fn(async () => {
    if (lookUp.mock.calls.length > 1) return;
    beforeWrite.mockImplementationOnce(held);
    await run.send("Is this one better?", photo);
  });
  const run = await startClaudeRun(false, false, undefined, notesApp(lookUp).connector);
  const done = run.continueRun(await run.send("Write the brief."));
  await vi.waitFor(() => expect(held).toHaveBeenCalled(), 10_000);
  await setTimeout(100);
  expect(lookUp).toHaveBeenCalledTimes(1);
  written.resolve();
  await done;
  expect(lookUp).toHaveBeenCalledTimes(2);
});

it.each(["user", "routine"])(
  "keeps both answers and their usage when Claude reads a photo after its final one (%s run)",
  async (trigger) => {
    let sent: Promise<string> | undefined;
    const app = notesApp(() => (sent ??= run.send("Is this one better?", photo)));
    const run = await startClaudeRun(false, false, undefined, app.connector);
    const runId = await run.send("Write the brief.");
    if (trigger === "routine") {
      const { routine } = await morningRoutine(run, null);
      await run.prisma.run.update({
        where: { id: runId },
        data: { trigger, routineId: routine.id },
      });
    }
    await run.continueRun(runId);
    const entries = await run.runEntries(runId);
    if (trigger === "routine") {
      // The thread shows what a routine ends on.
      expect(JSON.stringify(entries)).toMatch(/Brief written.*Photo judged/);
    } else {
      // A conversation keeps the closing record alone.
      expect(entries.find((entry) => entry.type === "run.recap")?.payload).toMatchObject({
        recap: { state: "available", facts: { results: ["Photo judged."] } },
      });
    }
    expect(
      await run.prisma.usageRecord.findMany({
        where: { runId },
        select: { inputTokens: true, outputTokens: true },
      }),
    ).toEqual([{ inputTokens: 210, outputTokens: 2 }]);
  },
);

it("leaves a message sent after Claude's last result to a follow-up run", async () => {
  const ended = new Promise<void>((resolve) => inputEnded.mockImplementationOnce(resolve));
  const app = notesApp(async () => {
    await ended;
    await run.send("Include the train.");
  });
  const run = await startClaudeRun(false, false, undefined, app.connector);
  const started = cliInputs.length;
  await run.continueRun(await run.send("Give up on the lookup."));
  expect(cliInputs.slice(started)).toEqual([expect.stringContaining("Give up on the lookup.")]);
  expect(await run.prisma.run.count({ where: { trigger: "follow_up", status: "queued" } })).toBe(1);
});

it("keeps the request of a messaging run once its question is answered", async () => {
  const run = await startClaudeRun(false, true);
  await run.prisma.bot.update({ where: { id: run.bot.id }, data: { thinkingLevel: "high" } });
  await run.login.auth(run.userId, { action: "logout" });
  const runId = await run.send("1. Pick a city.\n2. Ask me.\n3. Confirm.");
  await run.prisma.run.update({ where: { id: runId }, data: { trigger: "messaging" } });
  await run.continueRun(runId);
  expect(cliInputs.at(-1)!.split("Pick a city.")).toHaveLength(2);
  const card = await latestCard(run.prisma, runId);
  await run.events.answerRunInput({
    spaceId: run.spaceId,
    threadId: run.thread.id,
    runId,
    messageId: card.id,
    answeredByUserId: run.userId,
    answer: "choice-1",
  });
  const started = cliInputs.length;
  await run.continueRun(runId);
  const [resumed] = cliInputs.slice(started);
  expect(resumed!.split("Pick a city.")).toHaveLength(2);
  expect(resumed!.indexOf("Pick a city.")).toBeLessThan(resumed!.lastIndexOf("Paris"));
});

it.each([
  ["a run just started", "user", false],
  ["a messaging run just started", "messaging", false],
  ["a run whose last attempt died before it acted", "user", true],
])("gives Claude a second quick message once, with its photo (%s)", async (_, trigger, died) => {
  const run = await startClaudeRun(false, false, undefined, notesApp(async () => {}).connector);
  const runId = await run.send("Look up the itinerary.", photo);
  await run.prisma.run.update({ where: { id: runId }, data: { trigger } });
  expect(await run.send("Include the train.", photo)).toBe(runId);
  if (died) await run.prisma.steeringMessage.updateMany({ data: { runId, claimedAt: new Date() } });
  await run.continueRun(runId);
  expect(cliInputs.at(-1)!.split("Look up the itinerary.")).toHaveLength(2);
  // Only a message the person wrote in the app carries its own photo as the request.
  const photos = trigger === "user" ? 2 : 1;
  expect(await saidIn(run, runId)).toEqual([`Train asked 1 time, photos seen: ${photos}.`]);
});

it("resumes a question through Claude after switching the personal default to Pi", async () => {
  const run = await startClaudeRun(false, true);
  await run.prisma.bot.update({ where: { id: run.bot.id }, data: { thinkingLevel: "high" } });
  await run.login.auth(run.userId, { action: "logout" });
  const runId = await run.send("1. Pick a city.\n2. Ask me.\n3. Confirm.");
  await run.continueRun(runId);
  expect(await run.prisma.run.findUnique({ where: { id: runId } })).toMatchObject({
    status: "waiting_input",
    modelProvider: "anthropic",
    modelId: "haiku",
    thinkingLevel: "high",
    error: null,
  });
  await run.prisma.spaceMember.update({
    where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
    data: { agentHarness: "pi-native", harnessModel: null, modelAuto: false },
  });
  run.resolve.mockResolvedValue(null);
  const card = await latestCard(run.prisma, runId);
  await run.events.answerRunInput({
    spaceId: run.spaceId,
    threadId: run.thread.id,
    runId,
    messageId: card.id,
    answeredByUserId: run.userId,
    answer: "choice-1",
  });
  await run.continueRun(runId);
  run.model.assertComplete();
  expect(run.resolve.mock.calls).toEqual([[run.spaceId, run.userId]]);
  expect(
    (await run.runEntries(runId)).flatMap((e) =>
      e.type === "assistant.text" && e.payload.toPerson ? e.payload.blocks : [],
    ),
  ).toContainEqual(expect.objectContaining({ kind: "text", text: "Selected." }));
});

it("runs a Claude bot and its helper on Claude even with a Pi default", async () => {
  const run = await startClaudeRun(true, true);
  await run.prisma.bot.update({ where: { id: run.bot.id }, data: { thinkingLevel: "minimal" } });
  const runId = await run.send("Check with a helper.");
  await run.continueRun(runId);
  run.model.assertComplete();
  expect(await run.prisma.run.findUnique({ where: { id: runId } })).toMatchObject({
    status: "completed",
    error: null,
  });
  expect(run.decision.calls).toHaveLength(0);
  const helper = await run.prisma.run.findFirstOrThrow({ where: { parentRunId: runId } });
  expect(helper).toMatchObject({
    agentHarness: "claude-code",
    modelProvider: "anthropic",
    modelId: "opus",
  });
  expect(
    (await run.runEntries(helper.id)).flatMap((e) =>
      e.type === "tool.call" ? e.payload.name : [],
    ),
  ).toContain("search_runs");
  // Cached prompt tokens count as input, as they do for every other harness.
  expect(
    await run.prisma.usageRecord.findMany({
      where: { runId: { in: [runId, helper.id] } },
      select: { inputTokens: true, outputTokens: true },
    }),
  ).toEqual([
    { inputTokens: 105, outputTokens: 1 },
    { inputTokens: 105, outputTokens: 1 },
  ]);
});

it.each([
  ["a chosen model", true, "opus"],
  ["Auto", false, "haiku"],
])(
  "gives only the computer helper of a Claude bot on %s the screen tools",
  async (_mode, override, modelId) => {
    const run = await startClaudeRun(override);
    const runId = await run.send("Fill in the form.");
    await run.continueRun(runId);
    const helper = await run.prisma.run.findFirstOrThrow({ where: { parentRunId: runId } });
    await run.continueRun(helper.id);
    expect(await run.prisma.run.findUnique({ where: { id: helper.id } })).toMatchObject({
      status: "completed",
      agentHarness: "claude-code",
      modelId,
    });
    const [told] = (await run.runEntries(runId)).flatMap((e) =>
      e.type === "assistant.text" && e.payload.toPerson ? e.payload.blocks : [],
    );
    const botTools: string[] = JSON.parse(told?.kind === "text" ? told.text : "");
    expect(botTools).toContain("run_subagent");
    expect(botTools.filter((name) => /^(computer_|browser_|open_path$)/.test(name))).toEqual([]);

    const report = await run.prisma.sessionEntry.findFirstOrThrow({
      where: { type: "helper.report" },
    });
    const { listed, saw } = JSON.parse((report.payload as { report: string }).report);
    expect(listed).toEqual(expect.arrayContaining(["computer_observe", "computer_act"]));
    expect(listed).not.toContain("message_user");
    expect(saw).toContain("image");
  },
);

it.each([
  ["approved", "user", "allow", "published"],
  ["denied", "user", "deny", "User denied this action."],
  ["approved", "follow_up", "allow", "published"],
  // Woken by a helper: the message it handles is not its source.
  ["approved", "helper_wake", "allow", "published"],
])(
  "resumes a Claude run after an %s call with the request before what the call did (%s run)",
  async (_answer, trigger, reply, outcome) => {
    const contract = {
      name: "contract.pdf",
      mimeType: "application/pdf" as const,
      bytes: Buffer.from("%PDF-1.4"),
    };
    const { published, connector } = notesApp(() => run.send("Use this contract.", contract));
    const run = await startClaudeRun(false, false, undefined, connector);
    await run.prisma.actionApprovalRule.create({
      data: {
        spaceId: run.spaceId,
        createdByUserId: run.userId,
        effect: "require_approval",
        matchKind: "tool",
        matchValue: "publish_note",
      },
    });
    const fromPhoto = trigger !== "user";
    const runId = await run.send("Publish the plan.", fromPhoto ? photo : undefined);
    // A message sent while the bot was busy starts a follow-up run from the same kind of request.
    const { sourceMessageId } = await run.prisma.run.update({
      where: { id: runId },
      data: { trigger: trigger === "user" ? "user" : "follow_up" },
    });
    if (trigger === "helper_wake") {
      const { taskId } = await run.prisma.run.update({
        where: { id: runId },
        data: { sourceMessageId: null },
      });
      await run.prisma.task.update({
        where: { id: taskId },
        data: { prompt: "A helper you started wrote back." },
      });
    }
    if (trigger !== "user")
      await run.prisma.steeringMessage.create({
        data: { messageId: sourceMessageId!, botId: run.bot.id, userId: run.userId, runId },
      });
    await run.continueRun(runId);
    const reminder =
      "Before replying, check whether this message says how the person wants things done from now on, beyond this one item. If it does and your memory does not already say it, call mcp__tangow__remember first.";
    // The contract follows as its own user turn.
    if (trigger === "user") {
      expect(cliInputs.at(-2)).toContain(`${reminder}\n\nPublish the plan.`);
    } else {
      expect(cliInputs.at(-2)).not.toContain(reminder);
    }
    const card = await latestCard(run.prisma, runId);
    expect(await run.send("Mention the date.")).toBe(runId);
    await run.events.answerRunInput({
      spaceId: run.spaceId,
      threadId: run.thread.id,
      runId,
      messageId: card.id,
      answeredByUserId: run.userId,
      answer: reply,
    });
    const started = cliInputs.length;
    await run.continueRun(runId);
    expect(published).toEqual(reply === "allow" ? [{ title: "Plan" }] : []);
    const [resumed] = cliInputs.slice(started);
    if (!resumed) throw new Error("The run did not start the CLI again");
    expect(resumed).not.toContain(reminder);
    expect(JSON.stringify(await run.runEntries(runId))).not.toContain(reminder);
    // The request this run started from was already acted on: read after the call's outcome, it
    // asks the model to do it again.
    const asked = resumed.lastIndexOf("Publish the plan.");
    expect(asked).toBeGreaterThanOrEqual(0);
    expect(asked).toBeLessThan(resumed.indexOf(outcome));
    // Handled before the pause, the contract is not asked for again, but its file can be opened.
    expect(resumed.split("Use this contract.")).toHaveLength(2);
    expect(resumed.indexOf("Use this contract.")).toBeLessThan(resumed.indexOf(outcome));
    expect(resumed).toMatch(
      /"contract\.pdf" \(application\/pdf, 8 bytes\): "attachments\/.+\.pdf"/,
    );
    // Sent while the card waited, it is new to this attempt.
    expect(resumed.split("Mention the date.")).toHaveLength(2);
    expect(resumed.indexOf("Mention the date.")).toBeGreaterThan(resumed.indexOf(outcome));
    expect(await saidIn(run, runId)).toEqual([fromPhoto ? "Done with your photo." : "Done."]);
  },
);

it.each(["Find trains.", "Ask a helper for trains."])(
  "logs what Claude's own web search did as the run's work (%s)",
  async (prompt) => {
    const run = await startClaudeRun(true, true);
    const runId = await run.send(prompt);
    await run.continueRun(runId);
    expect(await run.prisma.run.findUnique({ where: { id: runId } })).toMatchObject({
      status: "completed",
      error: null,
    });
    const helper = await run.prisma.run.findFirst({ where: { parentRunId: runId } });
    const entries = await run.runEntries(helper?.id ?? runId);
    const call = entries.find((e) => e.type === "tool.call" && e.payload.name === "web_search");
    expect(call?.payload).toMatchObject({ native: true, input: expect.stringContaining("trains") });
    expect(
      entries.find(
        (e) =>
          e.type === "tool.result" &&
          call?.type === "tool.call" &&
          e.payload.callId === call.payload.callId,
      )?.payload,
    ).toMatchObject({ output: expect.stringContaining("https://example.test/"), isError: false });
    expect(
      (await run.runEntries(runId)).flatMap((e) =>
        e.type === "assistant.text" && e.payload.toPerson ? e.payload.blocks : [],
      ),
    ).toEqual([expect.objectContaining({ kind: "text", text: "Hourly." })]);
  },
);

type ExportedSpan = {
  name: string;
  parentSpanId?: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Array<{ key: string; value: { stringValue?: string } }>;
};

it("exports a Claude run with each model response, tool call and usage", async () => {
  const payloads: unknown[] = [];
  const exporter = new TraceExporter({ send: async (payload) => void payloads.push(payload) });
  const run = await startClaudeRun(true, true, { exporter });
  const runId = await run.send("Check with a helper.");
  await run.continueRun(runId);
  await exporter.flush();

  expect(payloads).toHaveLength(1);
  const spans = (payloads[0] as { resourceSpans: [{ scopeSpans: [{ spans: ExportedSpan[] }] }] })
    .resourceSpans[0].scopeSpans[0].spans;
  const attributes = (span: ExportedSpan) =>
    Object.fromEntries(span.attributes.map(({ key, value }) => [key, value.stringValue]));
  const [root, ...children] = spans;
  expect(root?.name).toBe("tangow.run");
  expect(attributes(root!)["langfuse.trace.metadata.runId"]).toBe(runId);
  expect(children.every((span) => span.parentSpanId)).toBe(true);
  expect(
    children.flatMap((span) => (span.name.startsWith("tool") ? span.name : [])).sort(),
  ).toEqual(["tool message_user", "tool run_subagent", "tool search_runs"]);
  // The bot asks a helper, then messages the user, then ends; the helper searches, answers, then
  // ends.
  const spansOfGenerations = children.filter((span) => span.name.startsWith("generation"));
  const generations = spansOfGenerations.map(attributes);
  expect(generations).toHaveLength(6);
  const helper = spansOfGenerations.filter(
    (span) => attributes(span)["langfuse.observation.metadata.agent"] === "Checker",
  );
  expect(helper).toHaveLength(3);
  // With no tool call in between, a request starts as the previous response ends.
  expect(helper[2]!.startTimeUnixNano).toBe(helper[1]!.endTimeUnixNano);
  for (const g of generations) {
    expect(g["langfuse.observation.model.name"]).toBe("claude-opus-test");
    expect(JSON.parse(g["langfuse.observation.usage_details"]!)).toEqual({
      input: 4,
      output: 3,
      cache_read: 100,
      cache_write: 2,
      total: 109,
    });
  }
  // Blocks of one response land in one generation.
  const first = JSON.parse(generations[0]!["langfuse.observation.output"]!);
  expect(first.content.map((block: { type: string }) => block.type)).toEqual([
    "thinking",
    "tool_use",
  ]);
  expect(
    generations.some((g) => g["langfuse.observation.output"]?.includes('"text":"Checked."')),
  ).toBe(true);
});

async function morningRoutine(
  run: Awaited<ReturnType<typeof startClaudeRun>>,
  internal: string | null = "morning",
) {
  const due = new Date(Date.now() - 1_000);
  const routine = await run.prisma.routine.create({
    data: {
      spaceId: run.spaceId,
      userId: run.userId,
      botId: run.bot.id,
      threadId: run.thread.id,
      internal,
      name: "morning",
      prompt: "",
      crons: ["0 8 * * *"],
      timezone: "UTC",
      active: true,
      nextRunAt: due,
    },
  });
  return { routine, due };
}

it("shows a Claude morning check-in above one unsent draft and pushes the message once", async () => {
  const acme = acmeApp();
  const run = await startClaudeRun(false, false, undefined, acme.connector);
  const { prisma, userId } = run;
  await prisma.space.update({ where: { id: run.spaceId }, data: { isDefault: true } });
  await prisma.user.update({ where: { id: userId }, data: { primaryBotId: run.bot.id } });
  await acme.install(prisma, run, []);
  const { routine, due } = await morningRoutine(run);
  await run.wakeRoutine(routine.id, due);
  const { id } = await prisma.run.findFirstOrThrow({ where: { routineId: routine.id } });
  await run.continueRun(id);

  const entries = await run.runEntries(id);
  expect(
    entries.filter((e) => e.type === "assistant.text" || e.type === "effect.requested"),
  ).toMatchObject([
    {
      type: "assistant.text",
      payload: { blocks: [{ kind: "text", text: "The team needs a date." }] },
    },
    { type: "effect.requested", payload: { card: { draft: { body: "Friday works." } } } },
  ]);
  expect(run.notifications.sent.map((push) => push.body)).toEqual(["The team needs a date."]);
  expect(acme.delivered).toEqual([]);
});

it("answers a photo sent after the person discarded the morning draft", async () => {
  const acme = acmeApp();
  const run = await startClaudeRun(false, false, undefined, acme.connector);
  const { prisma, userId, spaceId } = run;
  await prisma.space.update({ where: { id: spaceId }, data: { isDefault: true } });
  await prisma.user.update({ where: { id: userId }, data: { primaryBotId: run.bot.id } });
  await acme.install(prisma, run, []);
  const { routine, due } = await morningRoutine(run);
  await run.wakeRoutine(routine.id, due);
  const { id } = await prisma.run.findFirstOrThrow({ where: { routineId: routine.id } });
  await run.continueRun(id);
  const card = await latestCard(prisma, id);
  await run.events.answerRunInput({
    spaceId,
    threadId: run.thread.id,
    runId: id,
    messageId: card.id,
    answeredByUserId: userId,
    answer: "deny",
  });
  expect(await run.send("Can I tile this?", photo)).toBe(id);
  await run.continueRun(id);
  expect(await prisma.run.findUniqueOrThrow({ where: { id } })).toMatchObject({
    status: "completed",
    error: null,
  });

  const followUp = await prisma.run.findFirstOrThrow({ where: { trigger: "follow_up" } });
  await run.continueRun(followUp.id);
  expect(await saidIn(run, followUp.id)).toEqual(["Photos seen: 1."]);
  expect(cliInputs.at(-1)!.split("Can I tile this?")).toHaveLength(2);
  expect(await prisma.run.count({ where: { trigger: "follow_up" } })).toBe(1);
});

it("still sees a photo when the person asks about it in their next message", async () => {
  const run = await startClaudeRun();
  await run.continueRun(await run.send("Can I tile this?", photo));
  const next = await run.send("Same wall. Can I tile this?");
  await run.continueRun(next);
  expect(await saidIn(run, next)).toEqual(["Photos seen: 1."]);
  expect(cliInputs.at(-1)).toContain(photo.name);
});

it("checks Claude Auto availability at wake time without classifying the run", async () => {
  const run = await startClaudeRun();
  const { routine, due } = await morningRoutine(run);
  const where = { routineId: routine.id };
  run.resolve.mockResolvedValueOnce(null);
  await run.wakeRoutine(routine.id, due);
  expect(await run.prisma.run.count({ where })).toBe(0);

  await run.prisma.routine.update({ where: { id: routine.id }, data: { nextRunAt: due } });
  await run.wakeRoutine(routine.id, due);
  expect(await run.prisma.run.findFirst({ where })).toMatchObject({
    status: "queued",
    modelId: null,
  });
  expect(run.decision.calls).toHaveLength(0);
});
