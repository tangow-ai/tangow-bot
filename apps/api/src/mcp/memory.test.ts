import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AgentRunRequest, AgentRuntime } from "@tangow/adapter-kit";
import { EncryptedSecretStore, PostgresSessionLog, ScriptedAgentRuntime } from "@tangow/adapters";
import type { McpAccessScope } from "@tangow/auth";
import type { Actor, MessageBlock } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import {
  appendRunFinishedInTransaction,
  appendSessionEntryInTransaction,
  bootstrapUserSpace,
  createBotMessageInTransaction,
  createRepos,
  createSpaceForMember,
  createThreadMessage,
} from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { formatWebhookPrompt } from "../webhook-inbound.js";
import { mountMcp } from "./http.js";

const env = { signupsEnabled: "true", signupAllowlist: undefined };
const TEXT = (text: string): MessageBlock[] => [{ kind: "text", text }];

let database: PgliteDatabase;
const enqueue = vi.fn();
const secretStore = new EncryptedSecretStore("fixture");
const runtime: AgentRuntime = new ScriptedAgentRuntime();
const deployment = "fake-deployment-key";
const registered = "fake-registered-key";
const question = "What was decided?";
let router: ReturnType<typeof createRouter>;
let person: Person;
let people = 0;

type Person = Awaited<ReturnType<typeof newPerson>>;

beforeAll(async () => {
  database = await openPgliteDatabase();
  const { prisma } = database;

  router = createRouter({
    prisma,
    sessionLog: new PostgresSessionLog(prisma),
    jobs: { enqueue },
    env: {
      agentRuntime: "scripted",
      defaultProvider: "fake",
      defaultModel: "fake-model",
      webOrigin: "http://127.0.0.1:5173",
      screenProxySecret: "fake-test-secret",
      sandboxProvider: "fake",
    },
  } as unknown as RouterDeps);
}, 60_000);

afterAll(() => database?.close());

beforeEach(async () => {
  person = await newPerson();
  const { actor } = person;
  const secret = await secretStore.put(registered, {
    ...actor,
    operationId: "test",
    traceId: "test",
    signal: new AbortController().signal,
  });
  await database.prisma.agentSecret.create({
    data: {
      name: "EXAMPLE_KEY",
      space: { connect: { id: actor.spaceId } },
      createdByUser: { connect: { id: actor.userId } },
      secret: {
        create: { ...secret, userId: actor.userId, spaceId: actor.spaceId, kind: "agent" },
      },
    },
  });
});

/** Someone whose app was granted a team space, while their primary bot lives in their own. */
async function newPerson() {
  const { prisma } = database;
  const id = `reader-${++people}`;
  const email = `${id}@tangow.test`;
  await prisma.user.create({ data: { id, name: id, email } });
  const { spaceId: home } = await bootstrapUserSpace(prisma, { id }, env);
  const team = await createSpaceForMember(prisma, {
    currentSpaceId: home,
    userId: id,
    name: "Team",
  });
  const actor: Actor = { userId: id, spaceId: team.id, email, isDeploymentOwner: false };
  const botId = (await createRepos(prisma).ensurePrimaryBot({ ...actor, spaceId: home }))!;
  const thread = await prisma.thread.findFirstOrThrow({ where: { botId } });
  return {
    actor,
    home,
    botId,
    threadId: thread.id,
    sessionId: SessionId.parse(thread.sessionId),
  };
}

async function connect(scopes: McpAccessScope[], actor = person.actor, signal?: AbortSignal) {
  const app = new Hono();
  await mountMcp(app, {
    memory: { prisma: database.prisma, runtime, secretStore, secrets: [deployment] },
    grants: {
      resourceMetadataUrl: "http://127.0.0.1/.well-known/oauth-protected-resource/mcp",
      resolveMcpGrant: async () => ({ status: 200, grantId: "grant-1", ...actor, scopes }),
      recordMcpUse: async () => undefined,
    },
    router,
    trusted: () => true,
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://127.0.0.1/mcp"), {
      requestInit: { headers: { authorization: "Bearer test-token" } },
      fetch: (input, init) =>
        Promise.resolve(app.request(input as string, signal ? { ...init, signal } : init)),
    }),
  );
  return client;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const client = await connect(["tangow:memory"]);
  const reply = await client.callTool({ name, arguments: args });
  await client.close();
  return reply as {
    isError?: boolean;
    structuredContent?: { result: any };
    content: { text: string }[];
  };
}
const result = async (name: string, args?: Record<string, unknown>) => {
  const reply = await call(name, args);
  expect(reply.isError, reply.content[0]?.text).toBeUndefined();
  return reply.structuredContent!.result;
};

type Tx = Parameters<Parameters<PgliteDatabase["prisma"]["$transaction"]>[0]>[0];

const commit = (write: (tx: Tx) => Promise<unknown>) => database.prisma.$transaction(write);
async function startRun(data: { trigger?: string; sourceMessageId?: string } = {}) {
  const at = {
    spaceId: person.home,
    botId: person.botId,
    threadId: person.threadId,
    userId: person.actor.userId,
  };
  const task = await database.prisma.task.create({
    data: { ...at, prompt: "Work", status: "running" },
  });
  return database.prisma.run.create({
    data: {
      ...at,
      taskId: task.id,
      status: "running",
      trigger: "user",
      sessionId: person.sessionId,
      ...data,
    },
  });
}

const say = (tx: Tx, runId: string, blocks: MessageBlock[]) =>
  createBotMessageInTransaction(tx, {
    threadId: person.threadId,
    botId: person.botId,
    runId,
    blocks,
  });

const finish = (runId: string, text?: string, error?: string) =>
  commit(async (tx) => {
    if (text) await say(tx, runId, TEXT(text));
    const status = error ? "failed" : "completed";
    await tx.run.update({ where: { id: runId }, data: { status, error } });
    await appendRunFinishedInTransaction(
      tx,
      runId,
      error ? { status: "failed", error } : { status: "completed" },
    );
  });

async function addBot(name: string, spaceId = person.actor.spaceId) {
  return createRepos(database.prisma).createBot(
    { ...person.actor, spaceId },
    { name, title: "", description: "", instructions: "", notifyOnFinish: false },
  );
}

it("limits memory-only clients to two read tools and refuses direct calls across scopes", async () => {
  const memory = await connect(["tangow:memory"]);
  const { tools } = await memory.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(["ask_memory", "read_messages"]);
  expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  await expect(
    memory.callTool({
      name: "create_bot",
      arguments: { name: "Unwanted", instructions: "You help." },
    }),
  ).rejects.toThrow("Tool create_bot not found");
  await memory.close();
  const config = await connect(["tangow:configure"]);
  await expect(
    config.callTool({ name: "read_messages", arguments: { bot: person.botId } }),
  ).rejects.toThrow("Tool read_messages not found");
  await config.close();
});

it("recalls across spaces and private bots, bills the primary bot and leaves chat untouched", async () => {
  const { prisma } = database;
  const {
    botId,
    threadId,
    home,
    actor: { userId, spaceId },
  } = person;
  const other = await newPerson();
  const bot = await addBot("Writer");
  const marker = "never-include-thread-context";
  await createThreadMessage(prisma, { threadId, role: "user", blocks: TEXT(marker) });
  await prisma.memory.createMany({
    data: [
      { id: "project", userId, spaceId, text: `Lime ${registered}` },
      { id: "design", userId, spaceId, botId: bot.id, text: `Slate ${deployment}` },
      { id: "foreign", userId: other.actor.userId, spaceId: other.home, text: "Hidden fact" },
    ],
  });
  const requests: AgentRunRequest[] = [];
  runtime.run = async function* (request) {
    requests.push(request);
    const { history } = JSON.parse(request.prompt);
    const id = ["project", "design", "foreign"][history.length];
    if (id) yield { type: "done", answer: { name: "memory_read", value: { id } } };
    else {
      yield {
        type: "usage",
        provider: "scripted",
        model: "search",
        inputTokens: 7,
        outputTokens: 3,
      };
      yield {
        type: "done",
        answer: {
          name: "finish",
          value: {
            answer: `Lime and slate ${registered} ${deployment}`,
            sources: ["project", "design", "foreign"],
          },
        },
      };
    }
  };
  const counts = () =>
    Promise.all([
      prisma.sessionEntry.count(),
      prisma.run.count(),
      prisma.routine.count(),
      prisma.thread.count(),
    ]);
  const before = await counts();
  const answer = await result("ask_memory", { question });
  expect(answer).toMatchObject({
    answer: expect.stringContaining("Lime and slate"),
    sources: [
      { id: "project", excerpt: expect.stringContaining("Lime") },
      { id: "design", excerpt: expect.stringContaining("Slate") },
    ],
  });
  expect(await prisma.usageRecord.findMany({ where: { userId } })).toMatchObject([
    { spaceId: home, botId, runId: null, category: "recall", inputTokens: 7, outputTokens: 3 },
  ]);
  await result("ask_memory", { question });
  const traces = new Set(requests.map((r) => r.threadId));
  expect(traces.size).toBe(2);
  expect(traces.has(threadId)).toBe(false);
  for (const hidden of [registered, deployment, marker, "Hidden fact"])
    expect(JSON.stringify([answer, requests.map((r) => [r.prompt, r.history])])).not.toContain(
      hidden,
    );
  expect(await counts()).toEqual(before);
  expect(enqueue).not.toHaveBeenCalled();
});

it("suggests a narrower question when the search runs out of time", async () => {
  const deadline = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const timer = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((ms) => (ms === 45_000 ? deadline.signal : timeout(ms)));
  try {
    runtime.run = async function* () {
      deadline.abort();
      yield { type: "done", text: "" };
    };
    const reply = await call("ask_memory", { question });
    expect(reply.isError).toBe(true);
    expect(reply.content[0]?.text).toContain("Ask a narrower question.");
  } finally {
    timer.mockRestore();
  }
});

it("stops the running search when the HTTP client disconnects", async () => {
  const request = new AbortController();
  const client = await connect(["tangow:memory"], person.actor, request.signal);
  let stopped = false;
  runtime.run = async function* (_, context) {
    request.abort();
    stopped = context.signal.aborted;
    yield { type: "done", text: "" };
  };
  const reply = await client.callTool({ name: "ask_memory", arguments: { question } });
  expect(stopped).toBe(true);
  expect(reply.isError).toBe(true);
  await client.close();
});

it("explains how to restore a missing model without attempting a run", async () => {
  const descriptor = runtime.describe();
  const descriptorSpy = vi.spyOn(runtime, "describe").mockReturnValue({
    ...descriptor,
    capabilities: { ...descriptor.capabilities, scripted: false },
  });
  const run = vi.spyOn(runtime, "run");
  try {
    expect((await call("ask_memory", { question })).content[0]?.text).toContain(
      "connect one in Tangow",
    );
    expect(run).not.toHaveBeenCalled();
  } finally {
    descriptorSpy.mockRestore();
    run.mockRestore();
  }
});

it("cannot wake a missing primary or send a local-only bot's history to a model", async () => {
  const { prisma } = database;
  const {
    botId,
    actor: { userId },
  } = person;
  const routines = await prisma.routine.count();
  const runs = vi.spyOn(runtime, "run");
  try {
    await prisma.bot.update({
      where: { id: botId },
      data: { modelProvider: "local", modelId: "offline" },
    });
    expect((await call("ask_memory", { question })).isError).toBe(true);
    expect((await call("read_messages", { bot: botId })).content[0]?.text).toContain(
      "local or unavailable model",
    );
    await prisma.user.update({ where: { id: userId }, data: { primaryBotId: null } });
    const missing = await call("ask_memory", { question });
    expect(missing.content[0]?.text).toMatch(/main bot/i);
    expect(await prisma.user.findUnique({ where: { id: userId } })).toMatchObject({
      primaryBotId: null,
    });
    expect(await prisma.routine.count()).toBe(routines);
    expect(runs).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  } finally {
    runs.mockRestore();
  }
});

it("reads only eligible own bots by id or exact name and disambiguates across spaces", async () => {
  const { prisma } = database;
  const a = await addBot("Scout");
  const b = await addBot("Scout", person.home);
  const other = await newPerson();
  const ambiguous = await call("read_messages", { bot: "Scout" });
  expect(ambiguous.isError).toBe(true);
  expect(ambiguous.content[0]?.text).toContain("Team");
  const unknown = await call("read_messages", { bot: "Missing" });
  expect(unknown.content[0]?.text).toContain("Bots you can read:");
  expect(unknown.content[0]?.text).toContain("Scout");
  expect(unknown.content[0]?.text).not.toContain(other.botId);
  expect(
    (await call("read_messages", { bot: a.id, before: "invalid" })).content[0]?.text,
  ).toContain("Unknown cursor.");
  for (const id of [a.id, b.id]) expect(ambiguous.content[0]?.text).toContain(id);
  await prisma.bot.update({ where: { id: a.id }, data: { archivedAt: new Date() } });
  for (const bot of [a.id, other.botId, "scout"])
    expect((await call("read_messages", { bot })).isError).toBe(true);
  await createThreadMessage(prisma, { threadId: b.threadId, role: "user", blocks: TEXT("First") });
  await commit((tx) =>
    createBotMessageInTransaction(tx, {
      threadId: b.threadId,
      botId: b.id,
      blocks: [
        ...TEXT(`Last ${registered} ${deployment}`),
        {
          kind: "file",
          artifactId: "att",
          mimeType: "text/plain",
          name: `${registered}.txt`,
          size: 2,
        },
      ],
    }),
  );
  const newest = await result("read_messages", { bot: "Scout", limit: 1 });
  expect(newest.bot).toEqual({ id: b.id, name: "Scout" });
  expect(newest.messages).toMatchObject([
    {
      from: "bot",
      text: expect.stringContaining("Last"),
      attachments: [expect.stringContaining(".txt")],
    },
  ]);
  for (const secret of [registered, deployment])
    expect(JSON.stringify(newest)).not.toContain(secret);
  expect(await result("read_messages", { bot: b.id, before: newest.olderCursor })).toMatchObject({
    messages: [{ from: "user", text: "First" }],
    olderCursor: null,
  });
});

describe("reading messages", () => {
  it("returns a routine's visible report without exposing failed work", async () => {
    const { sessionId, botId } = person;
    const usage = { inputTokens: 4, outputTokens: 2 };
    for (const payload of [
      { status: "completed", usage, result: "Two meetings today." },
      { status: "failed", usage, error: "Timed out", result: "Incomplete draft" },
    ] as const) {
      const run = await startRun({ trigger: "routine" });
      await commit((tx) =>
        appendSessionEntryInTransaction(tx, {
          sessionId,
          botId,
          runId: run.id,
          type: "routine.finished",
          payload,
        }),
      );
    }
    const read = await result("read_messages", { bot: botId });
    expect(read.messages).toMatchObject([{ from: "bot", text: "Two meetings today." }]);
  });

  it("keeps card text, answers and direct chat but excludes delivery payloads and private proposals", async () => {
    const { sessionId, botId } = person;
    await commit(async (tx) => {
      await appendSessionEntryInTransaction(tx, {
        sessionId,
        botId,
        type: "effect.requested",
        payload: {
          effectId: "approve",
          effectKind: "send_email",
          proposal: { to: "private@example.test" },
          card: { kind: "ask", text: "Send the report?" },
        },
      });
      for (const [source, text] of [
        ["card", "Yes"],
        ["channel", formatWebhookPrompt({ event: "build", payload: "Delivery data" })],
        ["app", formatWebhookPrompt({ event: "build", payload: "Older delivery" })],
        ["app", 'Run routine "Triage":\nCheck it\n\nInbound webhook payload:\nOlder payload'],
        ["channel", "Got it"],
        ["app", 'Run routine "Triage" for me'],
        ["parent", "Internal request"],
      ] as const) {
        await appendSessionEntryInTransaction(tx, {
          sessionId,
          botId,
          type: "user.message",
          payload: { source, blocks: TEXT(text) },
        });
      }
    });
    const read = await result("read_messages", { bot: botId });
    expect(read.messages).toMatchObject([
      { from: "bot", text: "Send the report?" },
      { from: "user", text: "Yes" },
      { from: "user", text: "Got it" },
      { from: "user", text: 'Run routine "Triage" for me' },
    ]);
  });

  it("names the voice as the author of what it said alone", async () => {
    const { threadId, botId } = person;
    await createThreadMessage(database.prisma, {
      threadId,
      role: "user",
      voice: true,
      blocks: TEXT("What is the capital of Portugal?"),
    });
    await commit((tx) =>
      createBotMessageInTransaction(tx, { threadId, botId, voice: true, blocks: TEXT("Lisbon.") }),
    );
    const read = await result("read_messages", { bot: botId });
    expect(read.messages).toMatchObject([
      { from: "user", text: "What is the capital of Portugal?" },
      { from: "voice", text: "Lisbon." },
    ]);
  });

  it("finds messages behind more tool steps than a thread page holds", async () => {
    const run = await startRun();
    await commit((tx) => say(tx, run.id, TEXT("Before the steps.")));
    // Keep each transaction comfortably below the timeout on a busy test worker.
    for (let start = 0; start < 210; start += 30) {
      await commit(async (tx) => {
        for (let step = start; step < start + 30; step++) {
          await appendSessionEntryInTransaction(tx, {
            sessionId: person.sessionId,
            botId: person.botId,
            runId: run.id,
            type: "assistant.reasoning",
            payload: { text: `step ${step}` },
          });
        }
      });
    }
    expect(await result("read_messages", { bot: person.botId })).toMatchObject({
      messages: [{ text: "Before the steps." }],
    });
  }, 30_000);

  it("keeps bot exchanges, tool steps, reasoning and team cards out of every result", async () => {
    const run = await startRun();
    const step = { sessionId: person.sessionId, botId: person.botId, runId: run.id };
    let peerMessageId = "";
    await commit(async (tx) => {
      await appendSessionEntryInTransaction(tx, {
        ...step,
        type: "tool.call",
        payload: { callId: "c", name: "hidden_tool", input: "hidden-input" },
      });
      await say(tx, run.id, [
        { kind: "text", text: "Done." },
        {
          kind: "file",
          artifactId: "artifact-1",
          mimeType: "application/pdf",
          name: "trip.pdf",
          size: 3,
        },
        { kind: "reasoning", text: "hidden-reasoning" },
        { kind: "child_bot", botId: "hidden-bot", name: "hidden-child", status: "created" },
      ]);
      const peer = await appendSessionEntryInTransaction(tx, {
        type: "bot.message.received",
        sessionId: person.sessionId,
        feedBotId: person.botId,
        payload: {
          from: { kind: "bot", botId: "peer-1", name: "hidden-peer" },
          text: "hidden-question",
          intent: "request",
          hop: 1,
          exchangeId: "exchange-1" as never,
        },
      });
      peerMessageId = peer.id;
    });
    const peerRun = await startRun({ trigger: "bot_message", sourceMessageId: peerMessageId });
    await finish(peerRun.id, "hidden-answer");
    await finish(run.id);

    const read = await result("read_messages", { bot: person.botId });
    expect(read.messages).toMatchObject([{ text: "Done.", attachments: ["trip.pdf"] }]);
    expect(JSON.stringify(read)).not.toContain("hidden");
  });
});
