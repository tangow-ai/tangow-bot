import { createRouterClient } from "@orpc/server";
import { PostgresSessionLog } from "@tangow/adapters";
import type { ProductEvent } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import { appendedEntries, projectThreadItems } from "@tangow/core";
import { appendSessionEntryInTransaction, createGroupRepos, createThreadEvents } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

async function setup(onTestFinished: (close: () => Promise<void>) => void) {
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const owner = workerFixture(prisma);
  const member = workerFixture(prisma);
  await owner.seedOwner();
  await member.seedOwner();
  const spaceId = await owner.seedSpace();
  await owner.seedMembership(spaceId);
  const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
  const membership = {
    organizationId,
    userId: member.userId,
    role: "member",
    createdAt: new Date(),
  };
  await prisma.member.create({ data: { ...membership, id: "member" } });
  await prisma.spaceMember.create({ data: { ...membership, id: "membership", spaceId } });
  const actor = (userId: string) => ({
    spaceId,
    userId,
    email: `${userId}@tangow.test`,
    isDeploymentOwner: false,
  });
  const bot = await owner.seedBot(spaceId, null);
  const { id: groupId, threadId } = await createGroupRepos(prisma).createGroup(
    actor(owner.userId),
    { name: "Team", botIds: [bot.id] },
  );
  const events = createThreadEvents(prisma);
  const router = createRouter({
    prisma,
    events,
    jobs: { enqueue: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined) },
    sessionLog: new PostgresSessionLog(prisma),
    env: {
      agentRuntime: "scripted",
      sandboxProvider: "fake",
      defaultProvider: "fake",
      defaultModel: "fake-model",
    },
  } as RouterDeps);
  const client = (userId: string) =>
    createRouterClient(router, { context: { actor: actor(userId) } });
  const run = await owner.seedRun({ ...bot, threadId }, { status: "completed" });
  const sessionId = SessionId.parse(run.sessionId);
  const step = { sessionId, runId: run.id, botId: bot.id };
  return {
    prisma,
    owner,
    member,
    spaceId,
    bot,
    groupId,
    threadId,
    events,
    client,
    run,
    sessionId,
    step,
  };
}

it("lets each person put away a channel question and a single quoted answer settle it for everyone", async ({
  onTestFinished,
}) => {
  const { prisma, owner, member, groupId, client, step, bot } = await setup(onTestFinished);
  const question = "Where should the posters go?";
  const source = await prisma.$transaction((tx) =>
    appendSessionEntryInTransaction(tx, {
      ...step,
      type: "assistant.text",
      payload: {
        blocks: [{ kind: "text", text: `They arrive Friday. ${question}` }],
        yourTurn: { question, context: "They arrive Friday." },
        toPerson: true,
        midTurn: true,
      },
    }),
  );
  const requests = async (userId: string) =>
    (await client(userId).spaces.list()).spaces
      .flatMap((space) => space.replyRequests ?? [])
      .map((r) => r.entryId);
  expect(await requests(member.userId)).toEqual([]);
  await prisma.chatGroupPerson.create({ data: { groupId, userId: member.userId } });
  expect(await requests(owner.userId)).toEqual([source.id]);
  await client(owner.userId).threads.dismissQuestion({ groupId, entryId: source.id });
  expect(await requests(owner.userId)).toEqual([]);
  expect(await requests(member.userId)).toEqual([source.id]);
  const api = client(member.userId);
  const reply = { groupId, text: "Reception", replyRequestId: source.id };
  await api.threads.send(reply);
  await expect(api.threads.send(reply)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await requests(member.userId)).toEqual([]);
  const { entries } = await api.threads.get({ groupId });
  expect(entries.filter((entry) => entry.type === "user.message")).toMatchObject([
    {
      payload: {
        replyTo: { entryId: source.id, quote: question },
        authorId: member.userId,
        targets: [],
      },
    },
  ]);
  expect(entries.some((entry) => entry.type === "question.resolved")).toBe(false);
  expect(await prisma.run.count({ where: { userId: member.userId, botId: bot.id } })).toBe(0);
}, 60000);

it("keeps a question open across failed replies, and reopens it when its answer is rewound", async ({
  onTestFinished,
}) => {
  const { prisma, owner, client, bot } = await setup(onTestFinished);
  const api = client(owner.userId);
  const run = await owner.seedRun(bot, { status: "completed" });
  const details = { sessionId: SessionId.parse(run.sessionId), botId: bot.id, runId: run.id };
  const question = "Tuesday or Thursday?";
  const source = await prisma.$transaction((tx) =>
    appendSessionEntryInTransaction(tx, {
      ...details,
      type: "assistant.text",
      payload: {
        blocks: [{ kind: "text", text: question }],
        yourTurn: { question, options: ["Tuesday", "Thursday"] },
        toPerson: true,
        midTurn: true,
      },
    }),
  );
  const requests = async () =>
    (await api.spaces.list()).spaces
      .flatMap((space) => space.replyRequests ?? [])
      .map((r) => r.entryId);
  const other = await owner.seedRun(bot, { status: "waiting_input" });
  await prisma.$transaction((tx) =>
    appendSessionEntryInTransaction(tx, {
      ...details,
      runId: other.id,
      type: "assistant.ask",
      payload: { block: { kind: "ask", text: "A different question?" } },
    }),
  );
  const target = { botId: bot.id };
  const reply = { ...target, replyRequestId: source.id, text: "Tuesday" };
  await expect(api.threads.send(reply)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await requests()).toEqual([source.id]);
  expect(
    (await api.threads.get(target)).entries.filter((entry) => entry.type === "user.message"),
  ).toEqual([]);
  await prisma.run.update({ where: { id: other.id }, data: { status: "completed" } });
  await api.threads.send(reply);
  expect(await requests()).toEqual([]);
  const answer = (await api.threads.get(target)).entries.find(
    (entry) => entry.type === "user.message",
  )!;
  expect(answer.payload.replyTo).toEqual({ entryId: source.id, quote: question });
  await api.threads.rewind({ ...target, messageId: answer.id });
  expect(await requests()).toEqual([source.id]);
  await api.threads.clear(target);
  expect(await requests()).toEqual([]);
}, 60000);

it("projects group history and updates for each person, including a later member", async ({
  onTestFinished,
}) => {
  const {
    prisma,
    owner,
    member,
    spaceId,
    bot,
    groupId,
    threadId,
    events,
    client,
    run,
    sessionId,
    step,
  } = await setup(onTestFinished);
  const event = { spaceId, threadId, runId: run.id, botId: bot.id };
  const effectId = "approval";
  const proposed = { argument: "initial" };
  const approved = { argument: "edited" };
  const card = { kind: "ask" as const, text: "Approve?" };
  const usage = { inputTokens: 1, outputTokens: 1 };
  await prisma.$transaction(async (tx) => {
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "tool.call",
      payload: { callId: "call", name: "lookup", input: "input" },
    });
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "tool.result",
      payload: { callId: "call", output: "output", isError: false, artifactIds: [] },
    });
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "assistant.reasoning",
      payload: { text: "thought" },
    });
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "subagent",
      payload: {
        callId: "child",
        name: "helper",
        task: "task",
        model: { provider: "fake", id: "fake" },
        status: "completed",
        result: "result",
        usage,
      },
    });
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "effect.requested",
      payload: { effectKind: "send", effectId, proposal: proposed, card },
    });
  });
  await prisma.chatGroupPerson.create({ data: { groupId, userId: member.userId } });
  const viewers = [owner, member].map(({ userId }) => ({
    api: client(userId),
    own: userId === owner.userId,
  }));
  const streams = await Promise.all(
    viewers.map(({ api }) => api.threads.subscribe({ groupId, cursor: -1 })),
  );
  const received: ProductEvent[][] = [[], []];
  async function through(seq: number) {
    for (const [i, stream] of streams.entries()) {
      for (;;) {
        const { value, done } = await stream.next();
        if (done) throw new Error("Stream ended early");
        received[i]!.push(value);
        if (value.seq === seq) break;
      }
    }
  }
  await through((await events.append({ ...event, type: "run.started", payload: {} })).seq);
  await prisma.$transaction(async (tx) => {
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "effect.edited",
      payload: { effectId, proposal: approved, card: { ...card, text: "Updated" } },
    });
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "assistant.text",
      payload: {
        blocks: [
          { kind: "text", text: "Answer" },
          { kind: "reasoning", text: "detail" },
        ],
      },
    });
    await appendSessionEntryInTransaction(tx, {
      sessionId,
      botId: bot.id,
      type: "helper.report",
      payload: {
        helperId: "helper",
        profile: null,
        status: "completed",
        report: "report",
        unreadMessages: ["note"],
      },
    });
    await appendSessionEntryInTransaction(tx, {
      sessionId,
      botId: bot.id,
      type: "helper.question",
      payload: { helperId: "helper", question: "question" },
    });
    await appendSessionEntryInTransaction(tx, {
      ...step,
      type: "run.recap",
      payload: {
        version: 1,
        sessionId,
        outcome: { status: "completed", usage },
        recap: { state: "available", facts: { version: 1, results: ["fact"], references: [] } },
      },
    });
  });
  await events.append({
    ...event,
    type: "effect.edited",
    payload: { effectId, proposed, approved },
  });
  await events.append({ ...event, type: "agent.tool.completed", payload: { name: "lookup" } });
  await events.append({ ...event, type: "effect.recorded", payload: { effectId } });
  await through((await events.append({ ...event, type: "run.completed", payload: {} })).seq);
  for (const [i, { api, own }] of viewers.entries()) {
    await streams[i]!.return?.();
    const feed = received[i]!;
    expect(feed.filter((e) => e.type !== "session.entry.appended").map((e) => e.type)).toEqual(
      own
        ? [
            "run.started",
            "effect.edited",
            "agent.tool.completed",
            "effect.recorded",
            "run.completed",
          ]
        : ["run.started", "run.completed"],
    );
    if (own)
      expect(feed.find((e) => e.type === "effect.edited")?.payload).toEqual({
        effectId,
        proposed,
        approved,
      });
    const entries = (await api.threads.get({ groupId })).entries;
    const matches = await api.search.query({ q: "detail" });
    expect(matches.hits.map((hit) => hit.messageId)).toEqual(
      own ? [entries.find((e) => e.type === "assistant.text")!.id] : [],
    );
    expect((await api.bootstrap({ groupId })).thread?.entries).toEqual(entries);
    expect((await api.threads.messages({ groupId, includePeerRuns: true })).entries).toEqual(
      entries,
    );
    expect(feed.flatMap(appendedEntries)).toEqual(entries);
    expect(entries.map((e) => e.type)).toEqual([
      ...(own ? ["tool.call", "tool.result", "assistant.reasoning", "subagent"] : []),
      "effect.requested",
      "effect.edited",
      "assistant.text",
      "helper.report",
      "helper.question",
      "run.recap",
    ]);
    expect(entries.find((e) => e.type === "effect.requested")?.payload).toEqual({
      effectKind: "send",
      effectId,
      proposal: own ? proposed : {},
      card,
    });
    expect(projectThreadItems(entries).find((item) => item.kind === "effect")).toEqual(
      expect.objectContaining({
        proposal: own ? approved : {},
        card: { ...card, text: "Updated" },
      }),
    );
    expect(entries.find((e) => e.type === "assistant.text")?.payload.blocks).toEqual([
      { kind: "text", text: "Answer" },
      ...(own ? [{ kind: "reasoning", text: "detail" }] : []),
    ]);
    expect(entries.find((e) => e.type === "run.recap")?.payload).toMatchObject({
      outcome: { status: "completed" },
      recap: { state: "missing" },
    });
    expect(entries.find((e) => e.type === "helper.report")?.payload).toEqual({
      helperId: "helper",
      profile: null,
      status: "completed",
      report: "",
    });
    expect(entries.find((e) => e.type === "helper.question")?.payload.question).toBe("");
  }
}, 60_000);
