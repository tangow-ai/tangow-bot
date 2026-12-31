import { InMemoryJobQueue } from "@tangow/adapters";
import type { MessageBlock } from "@tangow/contracts";
import { SessionId } from "@tangow/contracts";
import { appendSessionEntryInTransaction, createThreadEvents } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it, onTestFinished } from "vitest";
import { workerFixture } from "../../../packages/adapters/src/worker-fixture.test-support.js";
import type { RouterDeps } from "./router.js";
import { sendVoiceMessage } from "./router.js";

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
    events: createThreadEvents(prisma),
    env: { agentRuntime: "scripted" },
  } as RouterDeps;
  const send = () =>
    sendVoiceMessage(deps, actor, {
      botId: bot.id,
      text: "Check tomorrow",
      clientNonce: "voice:session:request",
    });
  return { prisma, bot, owner, send };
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
