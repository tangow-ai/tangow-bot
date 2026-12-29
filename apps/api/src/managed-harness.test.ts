import { createRouterClient } from "@orpc/server";
import type { AgentRuntime } from "@tangow/adapter-kit";
import { InMemoryJobQueue } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import { UNKNOWN_MODEL_MESSAGE } from "@tangow/core";
import { setBotSharing } from "@tangow/db";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import type { HarnessAdapter } from "../../../packages/adapters/src/harness-registry.js";
import { harnessRegistry } from "../../../packages/adapters/src/harness-registry.js";
import { latestCard } from "../../../packages/testkit/src/index.js";
import { startWorkerRun } from "../../../packages/testkit/src/worker-run-fixture.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const id = vi.hoisted(() => "offline-notes");

// Extend only this suite's allowlist, including the two references in the routing response.
vi.mock(import("../../../packages/contracts/src/model-routing.js"), async (importOriginal) => {
  const contracts = await importOriginal();
  const { AgentHarnessSchema, ModelRoutingSchema } = contracts;
  const entries = { ...AgentHarnessSchema.enum, [id]: id };
  const harness = AgentHarnessSchema.clone({ ...AgentHarnessSchema.def, entries });
  const descriptor = ModelRoutingSchema.shape.harnesses.unwrap().element;
  return {
    ...contracts,
    AgentHarnessSchema: harness,
    ModelRoutingSchema: ModelRoutingSchema.extend({
      harness: harness.optional(),
      harnesses: descriptor.extend({ id: harness }).array().optional(),
    }),
  };
});

function notesRuntime(accounts: ReadonlySet<string>): AgentRuntime {
  return {
    describe: () => ({
      id,
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { streaming: false, compaction: false, scripted: false, tools: true },
    }),
    async abort() {},
    async *run({ model, history, prompt, executeTool }, context) {
      if (!context?.userId || !accounts.has(context.userId))
        throw new Error("Missing notes account");
      if (!executeTool) throw new Error("Missing controller tools");
      yield {
        type: "usage",
        provider: model.provider,
        model: model.id,
        inputTokens: 7,
        outputTokens: 3,
      };
      const saved = history
        .flatMap((turn) => turn.parts ?? [])
        .flatMap((part) => (part.type === "toolCalls" ? part.calls : []))
        .findLast((call) => call.name === "scratchpad_add");
      if (prompt.includes("Save the itinerary.") && !saved) {
        const args = { title: "Itinerary" };
        yield { type: "tool", name: "scratchpad_add", args, executionId: "note" };
        await executeTool("scratchpad_add", args, "note");
        return;
      }
      const message = saved
        ? `Saved ${JSON.parse(saved.output).item.title} with ${model.id}.`
        : model.id;
      const args = { message };
      yield { type: "tool", name: "message_user", args, executionId: "reply" };
      await executeTool("message_user", args, "reply");
      yield { type: "done" };
    },
  };
}

function registerNotes() {
  const accounts = new Set<string>();
  const adapter: HarnessAdapter = {
    declaration: { name: id, capabilities: ["native-loop"] },
    choices: {
      label: "Offline notes",
      auth: "none",
      models: {
        kind: "managed",
        defaultModel: "quartz",
        options: [
          { id: "quartz", label: "Quartz" },
          { id: "slate", label: "Slate" },
        ],
      },
    },
    transport: { kind: "controller", create: () => notesRuntime(accounts) },
    models: {
      kind: "managed",
      provider: "offline-provider",
      auto: null,
      async access(_, scope) {
        return accounts.has(scope.userId) ? {} : { error: "Notes access required" };
      },
      async select(_, _scope, choice) {
        if (!choice.model) throw new Error("Notes needs a fixed model");
        return { model: choice.model, credential: null };
      },
      prepare({ model }) {
        return { provider: model.provider, id: model.modelId };
      },
    },
  };
  Object.assign(harnessRegistry, { [id]: adapter });
  onTestFinished(() => {
    Reflect.deleteProperty(harnessRegistry, id);
  });
  return accounts;
}

async function sharedNotesBot() {
  const accounts = registerNotes();
  const run = await startWorkerRun({ steps: [] });
  onTestFinished(() => run.close());
  const { prisma, userId, spaceId, bot } = run;
  const jobs = new InMemoryJobQueue();
  onTestFinished(() => jobs.close());
  const router = createRouter({
    prisma,
    jobs,
    events: run.events,
    env: { agentRuntime: "worker" },
    decisionProviders: { resolve: async () => null },
  } as unknown as RouterDeps);
  const owner: Actor = { userId, spaceId, email: "owner@example.test", isDeploymentOwner: false };
  const member = { ...owner, userId: "reader", email: "reader@example.test" };
  const mine = createRouterClient(router, { context: { actor: owner } });
  const shared = createRouterClient(router, { context: { actor: member } });
  const botId = bot.id;
  const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
  const membership = {
    organizationId,
    userId: member.userId,
    createdAt: new Date(),
    role: "member",
  };
  await prisma.user.create({ data: { id: member.userId, email: member.email, name: "Reader" } });
  await prisma.member.create({ data: { ...membership, id: "reader-member" } });
  await prisma.spaceMember.create({ data: { ...membership, spaceId, id: "reader-space" } });
  await setBotSharing(prisma, owner, { botId, visibility: "space", userIds: [] });

  return { accounts, run, mine, shared, member };
}

it("runs a third controller with a bot override and preserves a shared caller's own model across approval", async () => {
  const { accounts, run, mine, shared, member } = await sharedNotesBot();
  const { prisma, userId, bot } = run;
  const botId = bot.id;
  accounts.add(userId);
  await mine.bots.update({ botId, modelProvider: id, modelId: "quartz" });
  await expect(shared.models.setDefault({ provider: id, modelId: "opus" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: UNKNOWN_MODEL_MESSAGE,
  });
  await shared.models.setDefault({ provider: id, modelId: "slate" });
  await expect(shared.models.routing()).resolves.toMatchObject({
    harness: id,
    harnesses: expect.arrayContaining([
      expect.objectContaining({ id: "pi-native" }),
      expect.objectContaining({ id: "claude-code" }),
      expect.objectContaining({ id, usedByBot: false, auto: "unsupported" }),
    ]),
  });

  const save = () => shared.threads.send({ botId, text: "Save the itinerary." });
  await expect(save()).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "Notes access required",
  });
  expect(await prisma.run.count()).toBe(0);
  expect(await prisma.sessionEntry.count({ where: { type: "user.message" } })).toBe(0);

  const { runId: ownId } = await mine.threads.send({ botId, text: "Which model?" });
  assert.isDefined(ownId);
  await run.continueRun(ownId);
  await expect(prisma.run.findUniqueOrThrow({ where: { id: ownId } })).resolves.toMatchObject({
    status: "completed",
    agentHarness: id,
    modelProvider: "offline-provider",
    modelId: "quartz",
  });

  accounts.delete(userId);
  accounts.add(member.userId);
  await shared.approvalRules.set({
    effect: "require_approval",
    matchKind: "tool",
    matchValue: "scratchpad_add",
  });
  const { runId } = await save();
  assert.isDefined(runId);
  const snapshot = {
    userId: member.userId,
    agentHarness: id,
    modelProvider: "offline-provider",
    modelId: "slate",
  };
  const where = { id: runId };
  await run.continueRun(runId);
  await expect(prisma.run.findUniqueOrThrow({ where })).resolves.toMatchObject({
    ...snapshot,
    status: "waiting_input",
  });
  expect(await prisma.scratchpadItem.count()).toBe(0);

  await shared.models.setAuto({ enabled: false });
  await expect(shared.models.routing()).resolves.toMatchObject({ harness: "pi-native" });
  const card = await latestCard(prisma, runId);
  await shared.threads.answer({ botId, runId, messageId: card.id, answer: "allow" });
  await run.restart().dispose();
  await run.continueRun(runId);

  const usage = {
    userId: member.userId,
    provider: "offline-provider",
    model: "slate",
    inputTokens: 7,
    outputTokens: 3,
  };
  await expect(
    prisma.run.findUniqueOrThrow({
      where,
      include: { usageRecords: true, effects: { where: { kind: "scratchpad_add" } } },
    }),
  ).resolves.toMatchObject({
    ...snapshot,
    error: null,
    status: "completed",
    usageRecords: [usage, usage],
    effects: [{ status: "completed" }],
  });
  expect(await prisma.scratchpadItem.findMany()).toMatchObject([
    { userId: member.userId, title: "Itinerary" },
  ]);
  expect(
    (await run.runEntries(runId)).flatMap((entry) =>
      entry.type === "assistant.text" && entry.payload.toPerson ? entry.payload.blocks : [],
    ),
  ).toMatchObject([{ kind: "text", text: "Saved Itinerary with slate." }]);
  run.model.assertComplete();
});
