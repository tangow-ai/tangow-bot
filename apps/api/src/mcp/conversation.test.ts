import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryJobQueue, InMemoryRealtimeFanout, PostgresSessionLog } from "@tangow/adapters";
import type { McpAccessScope } from "@tangow/auth";
import type { Actor, MessageBlock } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import type { ThreadEvents } from "@tangow/db";
import {
  appendRunFinishedInTransaction,
  appendSessionEntryInTransaction,
  bootstrapUserSpace,
  createBotMessageInTransaction,
  createRepos,
  createSpaceForMember,
  createThreadEvents,
} from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { mountMcp } from "./http.js";

const env = { signupsEnabled: "true", signupAllowlist: undefined };
const TEXT = (text: string): MessageBlock[] => [{ kind: "text", text }];

let database: PgliteDatabase;
let events: ThreadEvents;
let router: ReturnType<typeof createRouter>;
let person: Person;
let people = 0;

type Person = Awaited<ReturnType<typeof newPerson>>;

beforeAll(async () => {
  database = await openPgliteDatabase();
  const { prisma } = database;
  events = createThreadEvents(prisma, new InMemoryRealtimeFanout());
  router = createRouter({
    prisma,
    events,
    sessionLog: new PostgresSessionLog(prisma),
    jobs: new InMemoryJobQueue(),
    dataDir: "/tmp/tangow-mcp-conversation-test",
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
});

/** Someone whose app was granted a team space, while their primary bot lives in their own. */
async function newPerson() {
  const { prisma } = database;
  const id = `talker-${++people}`;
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

async function connect(scopes: McpAccessScope[], actor = person.actor) {
  const app = new Hono();
  await mountMcp(app, {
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
      fetch: (input, init) => Promise.resolve(app.request(input as string, init)),
    }),
  );
  return client;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const client = await connect(["tangow:read", "tangow:chat"]);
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

/** Commits what a worker would, and wakes whoever follows the thread. */
async function commit(write: (tx: Tx) => Promise<unknown>) {
  await database.prisma.$transaction(write);
  const last = await database.prisma.event.findFirst({
    where: { threadId: person.threadId },
    orderBy: { seq: "desc" },
  });
  await events.notify(person.threadId, last?.seq ?? 0);
}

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

const activeRun = () =>
  database.prisma.run.findFirstOrThrow({
    where: { threadId: person.threadId, status: { in: ["queued", "running"] } },
  });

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

/** The run waits on `ask`; with an effect kind, on that effect's card. */
async function park(runId: string, ask: MessageBlock, kind?: string, draft?: object) {
  const effect = kind
    ? await database.prisma.externalEffect.create({
        data: {
          spaceId: person.home,
          runId,
          kind,
          idempotencyKey: `key-${runId}`,
          status: "intended",
          request: { name: "Digest" },
          ...(draft ? { draft } : {}),
        },
      })
    : undefined;
  await commit(async (tx) => {
    await tx.run.update({ where: { id: runId }, data: { status: "waiting_input" } });
    if (!effect) return say(tx, runId, [ask]);
    return appendSessionEntryInTransaction(tx, {
      type: "effect.requested",
      sessionId: person.sessionId,
      botId: person.botId,
      runId,
      payload: {
        effectId: effect.id,
        effectKind: effect.kind,
        proposal: {},
        card: {
          ...(ask as Extract<MessageBlock, { kind: "ask" }>),
          approvalEffectId: effect.id,
          actions: [
            { id: "allow", label: "Allow" },
            { id: "deny", label: "Deny" },
          ],
        },
      },
    });
  });
  return effect;
}

const send = (text: string, extra: Record<string, unknown> = {}) =>
  result("send_message", { text, requestId: text, waitSeconds: 0, ...extra });

describe("MCP tools by scope", () => {
  it.each([
    [["tangow:read"], ["read_conversation", "wait_for_reply"]],
    [
      ["tangow:read", "tangow:chat"],
      ["read_conversation", "wait_for_reply", "send_message", "stop_work"],
    ],
  ] as const)("offers only what %j allows", async (scopes, names) => {
    const client = await connect([...scopes]);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(names);
    await client.close();
  });
});

describe("sending a message", () => {
  it("reaches the primary bot whatever space was granted, and returns its reply", async () => {
    const sending = send("What is next?", { waitSeconds: 20 });
    const run = await expect.poll(activeRun, { timeout: 5_000 }).toBeTruthy().then(activeRun);
    expect(run).toMatchObject({ botId: person.botId, spaceId: person.home, trigger: "user" });
    await finish(run.id, "Lunch with **Ana**.");

    expect(await sending).toMatchObject({
      delivered: true,
      state: "idle",
      messages: [{ from: "bot", text: "Lunch with **Ana**.", truncated: false }],
    });
  });

  it("sends once when the same request is retried, and returns what followed it", async () => {
    const first = await send("Book it");
    expect(first).toMatchObject({ delivered: true, state: "working", messages: [] });
    await finish((await activeRun()).id, "Booked.");
    const again = await send("Book it");
    expect(again).toMatchObject({
      delivered: true,
      state: "idle",
      messages: [{ text: "Booked." }],
    });
    await send("Book it", { requestId: "another" });

    const written = await result("read_conversation");
    expect(written.messages.map((message: { text: string }) => message.text)).toEqual([
      "Book it",
      "Booked.",
      "Book it",
    ]);
  });

  it("answers the bot's question", async () => {
    const run = await startRun();
    await park(run.id, {
      kind: "ask",
      text: "Which day?",
      questions: [
        {
          id: "day",
          question: "Which day?",
          options: [
            { id: "mon", label: "Monday" },
            { id: "tue", label: "Tuesday" },
          ],
        },
      ],
    });
    expect(await result("wait_for_reply", { cursor: -1, timeoutSeconds: 1 })).toEqual({
      state: "waiting",
      messages: [],
      cursor: expect.any(Number),
      pending: {
        kind: "question",
        text: "Which day?",
        options: ["Monday", "Tuesday"],
        answerWith: "send_message",
      },
    });

    expect(await send("Tuesday")).toMatchObject({ delivered: true, state: "working" });
    expect(await activeRun()).toMatchObject({ id: run.id, status: "queued" });
  });

  it("leaves a mail draft waiting and tells what it holds", async () => {
    const run = await startRun();
    const effect = await park(
      run.id,
      {
        kind: "ask",
        text: "Review before sending",
        draft: {
          app: { name: "Mail", logo: null },
          recipients: [{ role: "to", address: "someone@example.com" }],
          subject: "Hello",
          body: "See you at noon.",
        },
      },
      "GMAIL_SEND_EMAIL",
      { state: "pending", path: ["body"], proposed: "See you at noon." },
    );
    const refused = await send("Actually, wait");
    expect(refused).toMatchObject({
      delivered: false,
      state: "waiting",
      pending: { kind: "approval", answerWith: "tangow_app" },
    });
    expect(refused.pending.text).toContain("to: someone@example.com");
    expect(refused.pending.text).toContain("See you at noon.");
    expect(
      await database.prisma.externalEffect.findUniqueOrThrow({ where: { id: effect!.id } }),
    ).toMatchObject({ status: "intended" });
    expect((await result("read_conversation")).messages).toEqual([]);
  });

  it("does not resume a computer takeover", async () => {
    const run = await startRun();
    await commit(async (tx) => {
      await tx.run.update({ where: { id: run.id }, data: { status: "waiting_takeover" } });
      await say(tx, run.id, [
        { kind: "computer", state: "Needs you", text: "Sign in to the bank" },
      ]);
    });
    expect(await send("Go on")).toMatchObject({
      delivered: false,
      pending: { kind: "takeover", text: "Sign in to the bank", answerWith: "tangow_app" },
    });
    expect(await database.prisma.steeringMessage.count({ where: { runId: run.id } })).toBe(0);
  });

  it("puts a routine proposal aside, as typing in the app does", async () => {
    const run = await startRun();
    const effect = await park(
      run.id,
      { kind: "ask", text: "Create this routine?", proposal: "routine" },
      "routine_proposal",
    );
    expect(await send("Something else")).toMatchObject({ delivered: true, state: "working" });
    expect(
      await database.prisma.externalEffect.findUniqueOrThrow({ where: { id: effect!.id } }),
    ).toMatchObject({ status: "denied" });
  });
});

describe("waiting for a reply", () => {
  it("catches the later answer of a delegated task", async () => {
    await send("Ask the team");
    await finish((await activeRun()).id, "I asked them.");
    const { cursor, messages } = await result("wait_for_reply", { cursor: -1 });
    expect(messages).toMatchObject([{ text: "I asked them." }]);

    const waiting = result("wait_for_reply", { cursor, timeoutSeconds: 20 });
    const later = await startRun({ trigger: "follow_up" });
    await finish(later.id, "They said yes.");
    expect(await waiting).toMatchObject({ state: "idle", messages: [{ text: "They said yes." }] });
  });

  it("reports a failure once, then keeps waiting", async () => {
    await send("Try");
    await finish((await activeRun()).id, undefined, "secret provider error");
    const failed = await result("wait_for_reply", { cursor: -1 });
    expect(failed).toMatchObject({ state: "failed", messages: [] });
    expect(JSON.stringify(failed)).not.toContain("secret provider error");
    expect(
      await result("wait_for_reply", { cursor: failed.cursor, timeoutSeconds: 1 }),
    ).toMatchObject({ state: "idle", messages: [] });
  });

  it("returns what is there when time is up", async () => {
    await send("Long work");
    const run = await activeRun();
    await commit((tx) => say(tx, run.id, TEXT("Still looking.")));
    expect(await result("wait_for_reply", { cursor: -1, timeoutSeconds: 1 })).toMatchObject({
      state: "working",
      messages: [{ text: "Still looking." }],
    });
  });
});

describe("reading the conversation", () => {
  it("pages back through messages and cuts long ones", async () => {
    await commit(async (tx) => {
      for (const text of ["one", "two", "three ".repeat(100)]) {
        await createBotMessageInTransaction(tx, {
          threadId: person.threadId,
          botId: person.botId,
          blocks: TEXT(text),
        });
      }
    });
    const newest = await result("read_conversation", { limit: 2, maxChars: 200 });
    expect(newest).toMatchObject({
      state: "idle",
      messages: [{ text: "two" }, { truncated: true }],
    });
    expect(newest.messages[1].text.length).toBeLessThanOrEqual(200);
    const older = await result("read_conversation", { before: newest.olderCursor });
    expect(older).toMatchObject({ messages: [{ text: "one" }], olderCursor: null });
  });

  it("finds messages behind more tool steps than a thread page holds", async () => {
    const run = await startRun();
    await commit(async (tx) => {
      await say(tx, run.id, TEXT("Before the steps."));
      for (let step = 0; step < 210; step++) {
        await appendSessionEntryInTransaction(tx, {
          sessionId: person.sessionId,
          botId: person.botId,
          runId: run.id,
          type: "assistant.reasoning",
          payload: { text: `step ${step}` },
        });
      }
    });
    expect(await result("read_conversation")).toMatchObject({
      messages: [{ text: "Before the steps." }],
    });
    expect(await result("wait_for_reply", { cursor: -1, timeoutSeconds: 1 })).toMatchObject({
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

    const read = await result("read_conversation");
    expect(read.messages).toMatchObject([{ text: "Done.", attachments: ["trip.pdf"] }]);
    const turn = await result("wait_for_reply", { cursor: -1 });
    expect(turn.messages).toHaveLength(1);
    expect(JSON.stringify([read, turn])).not.toContain("hidden");
  });
});

it("stops the bot's work", async () => {
  await send("Count to a million");
  const run = await activeRun();
  expect(await result("stop_work")).toEqual({ stopped: true });
  expect((await database.prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
    "cancelled",
  );
});
