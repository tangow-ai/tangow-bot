import type { LiveVoiceEvent } from "@tangow/adapter-kit";
import { InMemoryJobQueue, ScriptedVoiceProvider } from "@tangow/adapters";
import type { MessageBlock } from "@tangow/contracts";
import { EntryId, SessionId } from "@tangow/contracts";
import {
  appendRunFinishedInTransaction,
  appendSessionEntryInTransaction,
  createThreadEvents,
  hiddenPeerRunIds,
  latestRunAsk,
  runMessages,
} from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished, vi } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import { startWorkerRun } from "../../../packages/testkit/src/worker-run-fixture.js";
import type { RouterDeps } from "./router.js";
import { sendVoiceMessage } from "./router.js";
import { createLiveVoiceSessions } from "./voice-live.js";
import { voiceLoop } from "./voice-loop.js";

async function setup() {
  const database = await openPgliteDatabase();
  onTestFinished(() => database.close());
  const { prisma } = database;
  const owner = workerFixture(prisma);
  await owner.seedOwner();
  const spaceId = await owner.seedSpace();
  await owner.seedMembership(spaceId);
  const bot = await owner.seedBot(spaceId, null);
  const actor = {
    spaceId,
    userId: owner.userId,
    email: "owner@example.test",
    isDeploymentOwner: false,
  };
  const jobs = new InMemoryJobQueue();
  onTestFinished(() => jobs.close());
  const deps = {
    prisma,
    jobs,
    events: createThreadEvents(prisma, undefined, { catchUpMs: 10 }),
    env: { agentRuntime: "scripted" },
  } as RouterDeps;
  const send = () =>
    sendVoiceMessage(deps, actor, {
      botId: bot.id,
      text: "Check tomorrow",
      clientNonce: "voice:session:request",
    });
  return { deps, actor, prisma, bot, owner, send };
}

it("starts one run for a repeated spoken request", async () => {
  const { prisma, send } = await setup();
  const sent = await send();
  expect(await send()).toEqual(sent);
  expect(await prisma.run.findMany()).toMatchObject([{ id: expect.any(String), status: "queued" }]);
  expect(await prisma.sessionEntry.findMany({ where: { type: "user.message" } })).toMatchObject([
    { payload: { source: "app", voice: true, clientNonce: "voice:session:request" } },
  ]);
});

it("steers a working run with the spoken message", async () => {
  const { prisma, owner, bot, send } = await setup();
  const run = await owner.seedRun(bot, { status: "running" });
  expect(await send()).toMatchObject({ runId: run.id });
  expect(await prisma.steeringMessage.findMany({ include: { message: true } })).toMatchObject([
    { runId: run.id, message: { payload: { voice: true } } },
  ]);
  expect(await prisma.run.count()).toBe(1);
});

it.each([
  ["question", false],
  ["secret", false],
  ["approval", false],
  ["draft", false],
  ["question", true],
] as const)("leaves a waiting %s untouched (another run working: %s)", async (waiting, working) => {
  const { prisma, owner, bot, send } = await setup();
  const run = await owner.seedRun(bot, { status: "waiting_input" });
  const step = { sessionId: SessionId.parse(run.sessionId), botId: bot.id, runId: run.id };
  const card: Extract<MessageBlock, { kind: "ask" }> = {
    kind: "ask",
    text: "Continue?",
    status: "pending",
  };
  if (waiting === "secret") card.input = "secret";
  if (waiting === "draft")
    card.draft = {
      app: { name: "Mail", logo: null },
      recipients: [{ role: "to", address: "reader@example.test" }],
      body: "Hello",
    };
  if (waiting === "approval" || waiting === "draft") {
    card.approvalEffectId = "effect";
    card.actions = [
      { id: "allow", label: "Allow" },
      { id: "deny", label: "Deny" },
    ];
    await prisma.externalEffect.create({
      data: {
        id: card.approvalEffectId,
        spaceId: bot.spaceId,
        runId: run.id,
        kind: "send",
        status: "intended",
        idempotencyKey: "send",
        request: { body: "Hello" },
        draft: card.draft && { state: "pending", path: ["body"], proposed: card.draft.body },
      },
    });
  }
  await prisma.$transaction((tx) =>
    appendSessionEntryInTransaction(
      tx,
      card.approvalEffectId
        ? {
            ...step,
            type: "effect.requested",
            payload: { effectKind: "send", effectId: card.approvalEffectId, proposal: {}, card },
          }
        : { ...step, type: "assistant.ask", payload: { block: card } },
    ),
  );
  if (working) await owner.seedRun(bot, { status: "running" });
  const runs = await prisma.run.findMany({ orderBy: { id: "asc" } });
  const effects = await prisma.externalEffect.findMany();
  const before = await prisma.sessionEntry.findMany();
  expect(await send()).toEqual({ waiting, runId: run.id });
  expect(await prisma.sessionEntry.findMany()).toEqual(before);
  expect(await prisma.externalEffect.findMany()).toEqual(effects);
  expect(await prisma.run.findMany({ orderBy: { id: "asc" } })).toEqual(runs);
  expect(await prisma.steeringMessage.count()).toBe(0);
});

async function conversation(
  data?: Omit<Awaited<ReturnType<typeof setup>>, "send">,
  send = sendVoiceMessage,
  spoken?: Promise<void>,
) {
  const { deps, prisma, bot, actor, owner } = data ?? (await setup());
  const answers: [string, string][] = [];
  const handled: unknown[] = [];
  const follow = deps.events.follow;
  deps.events.follow = async function* (...args) {
    for await (const event of follow(...args)) {
      yield event;
      // The loop asks for the next event only once it is done with this one.
      handled.push(event.payload);
    }
  };
  let push!: (event: LiveVoiceEvent) => void;
  const provider = new ScriptedVoiceProvider((emit) => {
    push = emit;
  });
  const sessions = createLiveVoiceSessions(prisma, async (input, context) => {
    const session = await provider.openLiveSession(
      {
        credential: { kind: "api-key", token: "fixture" },
        instructions: "",
        sdpOffer: input.sdpOffer,
      },
      context,
    );
    return {
      ...session,
      async answer(id, text) {
        answers.push([id, text]);
        await spoken;
        await session.answer(id, text);
      },
    };
  });
  let working!: () => boolean;
  const controller = new AbortController();
  onTestFinished(() => controller.abort());
  const stream = await sessions.start(
    actor,
    { botId: bot.id, sdpOffer: "m=audio 9 RTP/AVP 0" },
    controller.signal,
    (...args) => {
      const loop = voiceLoop(deps, send)(...args);
      working = loop.isWorking;
      return loop;
    },
  );
  await stream.getReader().read();
  function request(id: string, text = "Check my list") {
    push({ type: "speech" });
    push({ type: "request", id, text });
  }
  async function sent(count = 1) {
    await vi.waitFor(async () =>
      expect(await prisma.sessionEntry.count({ where: { type: "user.message" } })).toBe(count),
    );
    return prisma.run.findFirstOrThrow({ where: { botId: bot.id } });
  }
  async function say(
    runId: string,
    text: string | MessageBlock[],
    marks: { midTurn?: true; toPerson?: true },
  ) {
    const blocks: MessageBlock[] = typeof text === "string" ? [{ kind: "text", text }] : text;
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } });
    return prisma.$transaction((tx) =>
      appendSessionEntryInTransaction(tx, {
        type: "assistant.text",
        botId: bot.id,
        runId,
        sessionId: SessionId.parse(run.sessionId),
        payload: { blocks, ...marks },
      }),
    );
  }
  /** Logs something else on the thread and waits until the loop is done with it. */
  async function logUnrelated() {
    const other = await owner.seedRun(bot, { status: "running" });
    const { id } = await say(other.id, "Unrelated.", {});
    await vi.waitFor(() =>
      expect(handled).toContainEqual({ entries: [expect.objectContaining({ id })] }),
    );
  }
  async function finish(runId: string, blocks: MessageBlock[], status = "completed") {
    if (blocks.length) await say(runId, blocks, { midTurn: true, toPerson: true });
    await prisma.$transaction(async (tx) => {
      await tx.run.update({ where: { id: runId }, data: { status } });
      await appendRunFinishedInTransaction(
        tx,
        runId,
        status === "completed" ? { status: "completed" } : { status: "failed", error: "internal" },
      );
    });
  }
  async function ask(runId: string, block: Extract<MessageBlock, { kind: "ask" }>) {
    const run = await prisma.run.update({
      where: { id: runId },
      data: { status: "waiting_input" },
    });
    await prisma.$transaction((tx) =>
      appendSessionEntryInTransaction(tx, {
        sessionId: SessionId.parse(run.sessionId),
        botId: bot.id,
        runId,
        type: "assistant.ask",
        payload: { block },
      }),
    );
  }
  return {
    working,
    events: deps.events,
    request,
    sent,
    say,
    logUnrelated,
    finish,
    ask,
    answers,
    push,
    controller,
    prisma,
    owner,
    bot,
  };
}

it("sends before the turn, consumes speech once and answers the oldest joined request", async () => {
  const { request, sent, push, finish, answers, prisma } = await conversation();
  push({ type: "request", id: "unsolicited", text: "Ignore" });
  request("first");
  push({ type: "request", id: "duplicate", text: "Ignore" });
  const run = await sent();
  request("second", "Also tomorrow");
  await sent(2);
  const messages = await prisma.sessionEntry.findMany({
    where: { type: "user.message" },
    orderBy: { seq: "asc" },
  });
  expect(messages.map((m) => m.payload)).toMatchObject([
    { clientNonce: expect.stringMatching(/^voice:[^:]+:first$/) },
    { clientNonce: expect.stringMatching(/:second$/) },
  ]);
  await finish(run.id, [
    { kind: "meta", text: "Not spoken" },
    { kind: "text", text: "All done." },
  ]);
  await vi.waitFor(() => expect(answers).toEqual([["first", "All done."]]));
});

it("refers a draft to the screen without the body and answers again after completion", async () => {
  const { request, sent, ask, finish, answers } = await conversation();
  request("mail");
  const run = await sent();
  await ask(run.id, {
    kind: "ask",
    text: "Send?",
    draft: {
      app: { name: "Mail", logo: null },
      recipients: [{ role: "to", address: "the_first_reader@example.test" }],
      subject: "**Agenda**",
      body: "Private body",
    },
  });
  await vi.waitFor(() =>
    expect(answers).toEqual([
      ["mail", "Send Agenda to the_first_reader@example.test. Review on the screen."],
    ]),
  );
  await finish(run.id, [{ kind: "text", text: "Sent." }]);
  await vi.waitFor(() => expect(answers[1]).toEqual(["mail", "Sent."]));
});

it("announces a waiting card once when something else is logged on the thread", async () => {
  const { request, sent, ask, logUnrelated, answers } = await conversation();
  request("a");
  const run = await sent();
  await ask(run.id, { kind: "ask", text: "Which day?" });
  const card = ["a", "Which day? Answer on the screen."];
  await vi.waitFor(() => expect(answers).toEqual([card]));
  await logUnrelated();
  expect(answers).toEqual([card]);
});

it("never writes or repeats a spoken secret while a card waits", async () => {
  const { owner, bot, ask, request, answers, prisma } = await conversation();
  const run = await owner.seedRun(bot, { status: "running" });
  await ask(run.id, { kind: "ask", input: "secret", purpose: "password", text: "Password" });
  request("secret", "private input");
  await vi.waitFor(() =>
    expect(answers).toEqual([["secret", "Password. Enter the password on the screen."]]),
  );
  expect(await prisma.sessionEntry.count({ where: { type: "user.message" } })).toBe(0);
});

it.each(["failed", "completed"])("answers a %s run without speakable text", async (status) => {
  const { request, sent, finish, answers } = await conversation();
  request("a");
  const run = await sent();
  await finish(run.id, [], status);
  await vi.waitFor(() =>
    expect(answers).toEqual([
      [
        "a",
        status === "failed"
          ? "The bot could not finish. Details are in the thread."
          : "The result is in the thread.",
      ],
    ]),
  );
});

it("leaves a late question waiting in the thread after disconnect", async () => {
  const { request, sent, controller, ask, answers, prisma } = await conversation();
  request("a");
  const run = await sent();
  controller.abort();
  expect((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("queued");
  await ask(run.id, { kind: "ask", text: "Which day?" });
  expect((await latestRunAsk(prisma, run.id))?.block.text).toBe("Which day?");
  expect(answers).toEqual([]);
});

it("lets the bot finish in the thread after disconnect", async () => {
  const { request, sent, controller, finish, answers, prisma } = await conversation();
  request("a");
  const run = await sent();
  controller.abort();
  expect((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("queued");
  await finish(run.id, [{ kind: "text", text: "Finished." }]);
  expect((await runMessages(prisma, run.id)).at(-1)?.blocks).toEqual([
    { kind: "text", text: "Finished." },
  ]);
  expect(answers).toEqual([]);
});

it("ignores an unrelated run while waiting for the voice result", async () => {
  const { request, sent, owner, bot, finish, answers, prisma } = await conversation();
  request("a");
  const run = await sent();
  const other = await owner.seedRun(bot, { status: "running" });
  await finish(other.id, [{ kind: "text", text: "Unrelated." }]);
  expect((await runMessages(prisma, other.id)).at(-1)?.blocks).toEqual([
    { kind: "text", text: "Unrelated." },
  ]);
  await finish(run.id, [{ kind: "text", text: "Requested." }]);
  await vi.waitFor(() => expect(answers).toEqual([["a", "Requested."]]));
});

it.each([
  ["the final text written for another bot", true, {}],
  ["mid-turn text not addressed to the person", false, { midTurn: true }],
] as const)("speaks the message to the person, never %s", async (_, hidden, marks) => {
  const { request, sent, say, finish, answers, owner, bot, prisma } = await conversation();
  const run = await owner.seedRun(bot, { status: "running" });
  if (hidden) {
    const peer = await owner.seedBot(bot.spaceId, null);
    const received = await prisma.$transaction((tx) =>
      appendSessionEntryInTransaction(tx, {
        type: "bot.message.received",
        sessionId: SessionId.parse(run.sessionId),
        botId: bot.id,
        payload: {
          from: { kind: "bot", botId: peer.id, name: peer.name },
          text: "Weather?",
          intent: "request",
          hop: 1,
          exchangeId: EntryId.parse("exchange"),
        },
      }),
    );
    await prisma.run.update({
      where: { id: run.id },
      data: { trigger: "bot_message", sourceMessageId: received.id },
    });
  }
  expect((await hiddenPeerRunIds(prisma, [run.id])).has(run.id)).toBe(hidden);
  request("weather", "Tell me too");
  await sent();
  expect(await prisma.steeringMessage.findMany()).toMatchObject([{ runId: run.id }]);
  await say(run.id, "It is sunny.", { midTurn: true, toPerson: true });
  await say(run.id, "Private notes.", marks);
  await finish(run.id, []);
  await vi.waitFor(() => expect(answers).toEqual([["weather", "It is sunny."]]));
});

it("speaks message_user from the real executor without private final text", async () => {
  const worker = await startWorkerRun({
    computerScope: "none",
    steps: [
      {
        expect() {},
        response: {
          type: "tool",
          id: "reply",
          name: "message_user",
          arguments: { message: "It is sunny." },
        },
      },
      { expect() {}, response: { type: "text", text: "Private notes." } },
    ],
  });
  onTestFinished(() => worker.close());
  const { prisma, bot, userId, spaceId } = worker;
  const jobs = new InMemoryJobQueue();
  onTestFinished(() => jobs.close());
  const deps = {
    prisma,
    events: createThreadEvents(prisma, undefined, { catchUpMs: 10 }),
    jobs,
    env: { agentRuntime: "scripted" },
  } as RouterDeps;
  const { request, sent, answers } = await conversation({
    deps,
    actor: { userId, spaceId, email: "worker@example.test", isDeploymentOwner: false },
    prisma,
    bot,
    owner: workerFixture(prisma),
  });
  request("weather", "Weather?");
  const run = await sent();
  await worker.continueRun(run.id);
  await vi.waitFor(() => expect(answers).toEqual([["weather", "It is sunny."]]));
});

it("reports a refused send and accepts the next request without retrying", async () => {
  const send = vi.fn(sendVoiceMessage).mockRejectedValueOnce(new Error("refused"));
  const { request, sent, answers } = await conversation(undefined, send);
  request("first");
  await vi.waitFor(() => expect(answers).toEqual([["first", "The message was not sent."]]));
  request("second");
  await sent();
  expect(send).toHaveBeenCalledTimes(2);
});

it("follows unread steering through finalization and keeps the oldest moved request", async () => {
  const { request, sent, prisma, owner, events, working, answers, finish } = await conversation();
  request("first");
  const run = await sent();
  await prisma.run.update({
    where: { id: run.id },
    data: { status: "running", leaseOwner: "worker", leaseFence: 1 },
  });
  const attempt = await owner.seedAttempt(run.id);
  request("second", "Also tomorrow");
  request("third", "And Friday");
  await sent(3);
  const result = await events.finalizeRun({
    spaceId: run.spaceId,
    botId: run.botId,
    threadId: run.threadId,
    runId: run.id,
    taskId: run.taskId,
    attemptId: attempt.id,
    leaseOwner: "worker",
    leaseFence: 1,
    outcome: "completed",
    blocks: [{ kind: "text", text: "Answer one." }],
  });
  if (result === false || !result.continuationRunId) throw new Error("Missing continuation");
  await vi.waitFor(() => expect(answers).toEqual([["first", "Answer one."]]));
  expect(working()).toBe(true);
  await finish(result.continuationRunId, [{ kind: "text", text: "Answer two." }]);
  await vi.waitFor(() => expect(answers[1]).toEqual(["second", "Answer two."]));
});

it("follows unread steering to the routine run that will read it, never the ended run", async () => {
  const { request, sent, prisma, owner, bot, events, ask, answers, finish } = await conversation();
  const lease = { leaseOwner: "worker", leaseFence: 1 };
  const run = await owner.seedRun(bot, { status: "running" });
  await prisma.run.update({ where: { id: run.id }, data: lease });
  const attempt = await owner.seedAttempt(run.id);
  request("late");
  await sent();
  const scope = { spaceId: bot.spaceId, botId: bot.id, threadId: bot.threadId };
  const routine = await prisma.routine.create({
    data: { ...scope, userId: owner.userId, name: "Digest", prompt: "Digest", crons: [] },
  });
  const other = await owner.seedRun(bot, { status: "running" });
  await prisma.run.update({
    where: { id: other.id },
    data: { trigger: "routine", routineId: routine.id },
  });
  await ask(other.id, { kind: "ask", text: "Which list?" });
  const result = await events.finalizeRun({
    ...scope,
    ...lease,
    runId: run.id,
    taskId: run.taskId,
    attemptId: attempt.id,
    outcome: "completed",
    blocks: [{ kind: "text", text: "Unrelated answer." }],
  });
  expect(result).toMatchObject({ continuationRunId: null });
  const card = ["late", "Which list? Answer on the screen."];
  await vi.waitFor(() => expect(answers).toEqual([card]));
  await prisma.run.update({ where: { id: other.id }, data: { ...lease, status: "running" } });
  const claim = { ...lease, threadId: bot.threadId, botId: bot.id, runId: other.id, seenIds: [] };
  expect(await events.claimSteering(claim)).toHaveLength(1);
  await finish(other.id, [{ kind: "text", text: "Your list is empty." }]);
  await vi.waitFor(() => expect(answers).toEqual([card, ["late", "Your list is empty."]]));
});

it("answers a request that joined a run whose last answer is still being given", async () => {
  const accepted = Promise.withResolvers<void>();
  const spoken = Promise.withResolvers<void>();
  const send: typeof sendVoiceMessage = async (deps, actor, input) => {
    const result = await sendVoiceMessage(deps, actor, input);
    if (input.text === "Also tomorrow") await accepted.promise;
    return result;
  };
  const { request, sent, working, finish, answers } = await conversation(
    undefined,
    send,
    spoken.promise,
  );
  request("first");
  const run = await sent();
  request("second", "Also tomorrow");
  await sent(2);
  await finish(run.id, [{ kind: "text", text: "All done." }]);
  await vi.waitFor(() => expect(answers).toEqual([["first", "All done."]]));
  accepted.resolve();
  await vi.waitFor(() => expect(answers[1]).toEqual(["second", "All done."]));
  expect(working()).toBe(true);
  spoken.resolve();
  await vi.waitFor(() => expect(working()).toBe(false));
});

it("announces takeover once and stops counting it as work", async () => {
  const { request, sent, events, prisma, working, answers, logUnrelated, finish } =
    await conversation();
  request("a");
  const run = await sent();
  await prisma.run.update({ where: { id: run.id }, data: { status: "waiting_takeover" } });
  await events.append({
    threadId: run.threadId,
    spaceId: run.spaceId,
    botId: run.botId,
    runId: run.id,
    type: "computer.takeover.requested",
    payload: { reason: "Sign in to Mail" },
  });
  const takeover = ["a", "Sign in to Mail. Take over on the screen."];
  await vi.waitFor(() => expect(answers).toEqual([takeover]));
  expect(working()).toBe(false);
  await logUnrelated();
  expect(answers).toEqual([takeover]);
  await finish(run.id, []);
  await vi.waitFor(() => expect(answers[1]).toEqual(["a", "The result is in the thread."]));
});

it.each([
  ["card", "", "The result is in the thread."],
  ["card", "The draft was sent.", "The draft was sent."],
  ["takeover", "", "The result is in the thread."],
  ["takeover", "You are signed in.", "You are signed in."],
] as const)(
  "after a %s, speaks only what the bot wrote since (%j)",
  async (pause, after, spoken) => {
    const { request, sent, say, ask, finish, answers, events, prisma, owner, bot } =
      await conversation();
    request("a");
    const { id: runId, spaceId, threadId, botId } = await sent();
    const lease = { leaseOwner: "worker", leaseFence: 1 };
    await prisma.run.update({ where: { id: runId }, data: { ...lease, status: "running" } });
    await say(runId, "I am preparing it.", { midTurn: true, toPerson: true });
    if (pause === "card") {
      await ask(runId, { kind: "ask", text: "Continue?" });
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await prisma.run.update({ where: { id: runId }, data: { status: "running" } });
    } else {
      const { id: attemptId } = await owner.seedAttempt(runId);
      const { id: computerId } = await owner.seedComputer(spaceId, { userId: owner.userId });
      const target = { spaceId, botId, runId, computerId };
      await events.pauseRunForTakeover({
        ...target,
        ...lease,
        threadId,
        attemptId,
        reason: "Sign in",
      });
      await vi.waitFor(() => expect(answers).toHaveLength(1));
      await prisma.computer.update({
        where: { id: computerId },
        data: { controlHolder: "user", controlBotId: bot.id, controlLeaseId: "control" },
      });
      await events.finalizeComputerControlRelease({
        ...target,
        leaseId: "control",
        holder: "bot",
        reason: "done",
      });
    }
    if (after) await say(runId, after, {});
    await finish(runId, []);
    await vi.waitFor(() => expect(answers[1]).toEqual(["a", spoken]));
  },
);

it("cleans and bounds a long question without losing the screen instruction", async () => {
  const { request, sent, ask, answers } = await conversation();
  request("a");
  const run = await sent();
  await ask(run.id, { kind: "ask", text: `**Which** https://example.test ${"x".repeat(20000)}` });
  await vi.waitFor(() => expect(answers.length).toBe(1));
  expect(answers[0][1].length).toBeLessThanOrEqual(1500);
  expect(answers[0][1]).toMatch(/^Which a link .*Answer on the screen\.$/);
});

it("reports a missing card and then a stop without claiming failure", async () => {
  const { request, sent, prisma, events, answers } = await conversation();
  request("a");
  const run = await sent();
  const target = { threadId: run.threadId, spaceId: run.spaceId, botId: run.botId, runId: run.id };
  await prisma.run.update({ where: { id: run.id }, data: { status: "waiting_input" } });
  await events.append({ ...target, type: "thread.ask", payload: {} });
  await vi.waitFor(() =>
    expect(answers[0]).toEqual(["a", "The bot is waiting for you on the screen."]),
  );
  await prisma.$transaction(async (tx) => {
    await appendRunFinishedInTransaction(tx, run.id, { status: "cancelled" });
    await tx.run.update({ where: { id: run.id }, data: { status: "cancelled" } });
  });
  await vi.waitFor(() => expect(answers[1]).toEqual(["a", "The run was stopped."]));
});
