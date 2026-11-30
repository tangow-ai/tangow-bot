import { WAKE_SKIPPED_NOTE } from "@tangow/adapters";
import { ONCE_ROUTINE_CRON } from "@tangow/core";
import { syncWakeRoutines } from "@tangow/db";
import { afterEach, expect, it } from "vitest";
import { acmeApp } from "./draft-app.test-support.js";
import { latestCard } from "./index.js";
import type { ModelEmulatorRequest } from "./model-emulator.js";
import { prepares } from "./model-emulator.js";
import { startWorkerRun } from "./worker-run-fixture.js";

const SEND = "mcp__acme__acme_send_mail";
const IN_TWO_DAYS = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
const seen = (request: ModelEmulatorRequest) => JSON.stringify(request.messages);
const offered = (request: ModelEmulatorRequest) =>
  request.tools?.map((tool) => tool.function.name.replace(/^mcp__tangow__/, "")) ?? [];
const said = (request: ModelEmulatorRequest, text: string) =>
  expect(JSON.stringify(request.messages.at(-1))).toContain(text);

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

/** The fixture's bot as its person's primary bot, with its wakes set up in Paris time. */
async function primaryBot(
  steps: Parameters<typeof startWorkerRun>[0]["steps"],
  options: { tools?: object; computer?: boolean } = {},
) {
  const run = await startWorkerRun({
    steps,
    computerScope: options.computer ? "dedicated" : "none",
    ...(options.tools ? { tools: options.tools as never } : {}),
  });
  cleanups.push(() => run.close());
  await run.prisma.user.update({
    where: { id: run.userId },
    data: { primaryBotId: run.bot.id, timezone: "Europe/Paris" },
  });
  await syncWakeRoutines(run.prisma, run.userId);
  const dueAt = new Date(Date.now() - 1_000);
  const wake = async (routineId = `wake-morning-${run.userId}`) => {
    await run.prisma.routine.update({ where: { id: routineId }, data: { nextRunAt: dueAt } });
    await run.wakeRoutine(routineId, dueAt);
    return run.prisma.run.findFirst({ where: { routineId } });
  };
  return { run, wake };
}

it("shows a wake's message, then its one draft card, and refuses every other write", async () => {
  const acme = acmeApp();
  const draft = { to: "bo@example.test", subject: "Deck", body: "Here it is." };
  const { run, wake } = await primaryBot(
    [
      {
        expect(request) {
          expect(seen(request)).toContain("It is the start of Worker's day.");
          const tools = offered(request);
          expect(tools).toEqual(expect.arrayContaining(["wake_me_at", "read"]));
          for (const hidden of [
            "schedule_create",
            "write",
            "edit",
            "bash",
            "run_subagent",
            "ask_user",
            "request_takeover",
          ]) {
            expect(tools).not.toContain(hidden);
          }
        },
        response: {
          type: "tool",
          id: "post",
          name: "mcp__acme__acme_post_update",
          arguments: { room: "R0TEAM", text: "Morning." },
        },
      },
      {
        expect: (request) => said(request, "a wake only reads"),
        // Its name reads like a lookup, but the app says it writes.
        response: {
          type: "tool",
          id: "status",
          name: "mcp__acme__acme_get_status",
          arguments: { room: "R0TEAM" },
        },
      },
      {
        expect: (request) => said(request, "acme_get_status changes something"),
        response: {
          type: "tool",
          id: "check",
          text: "Checking on Bo.",
          name: "wake_me_at",
          arguments: { at: IN_TWO_DAYS, reason: "See whether Bo replied." },
        },
      },
      {
        expect() {},
        // No text of its own: the narration before the check must not become its message.
        response: { type: "tool", id: "bare-send", name: SEND, arguments: draft },
      },
      {
        expect: (request) => said(request, "Write your message to the user first"),
        response: {
          type: "tool",
          id: "unshowable",
          text: "Bo needs the deck.",
          name: SEND,
          arguments: { ...draft, subject: "Deck, again" },
        },
      },
      prepares(),
      {
        expect: (request) => said(request, "could not be shown as a draft"),
        response: {
          type: "tool",
          id: "send",
          text: "Bo needs the deck before noon.",
          name: SEND,
          arguments: draft,
        },
      },
      prepares({
        card: "mail",
        recipients: [{ role: "to", path: ["to"], shape: "one", addresses: [draft.to] }],
        subject: { path: ["subject"], value: draft.subject },
        body: { path: ["body"], value: draft.body },
        unshown: [],
      }),
      {
        expect() {},
        response: {
          type: "tool",
          id: "send-again",
          name: SEND,
          arguments: { ...draft, to: "cy@example.test" },
        },
      },
      {
        expect: (request) => said(request, "You already prepared a draft during this wake."),
        response: { type: "text", text: "Sent it to Bo." },
      },
    ],
    { tools: acme.connector, computer: true },
  );
  await acme.install(run.prisma, run, []);

  const woken = await wake();
  await run.continueRun(woken!.id);

  // The check the bot set itself is a hidden wake in its own thread, its reason never trusted.
  expect(
    await run.prisma.routine.findFirstOrThrow({ where: { internal: "followup" } }),
  ).toMatchObject({
    threadId: run.thread.id,
    prompt: "See whether Bo replied.",
    untrustedPrompt: true,
  });
  const card = await latestCard(run.prisma, woken!.id);
  expect(card.block).toMatchObject({ draft: { body: draft.body } });

  expect(
    await run.events.answerRunInput({
      spaceId: run.spaceId,
      threadId: run.thread.id,
      runId: woken!.id,
      messageId: card.id,
      answeredByUserId: run.userId,
      answer: "allow",
    }),
  ).toBe(true);
  await run.continueRun(woken!.id);

  run.model.assertComplete();
  expect(acme.delivered.map(({ tool, args }) => [tool, args.to])).toEqual([[SEND, draft.to]]);
  // The person reads one message, right before its card, and nothing after the draft is answered.
  const messages = await run.prisma.sessionEntry.findMany({
    where: { runId: woken!.id, type: "assistant.text" },
  });
  expect(messages.map((entry) => JSON.stringify(entry.payload))).toEqual([
    expect.stringContaining("Bo needs the deck before noon."),
  ]);
  expect(
    await run.prisma.sessionEntry.count({ where: { id: card.id, seq: { gt: messages[0]!.seq } } }),
  ).toBe(1);
  expect(await run.prisma.run.findUniqueOrThrow({ where: { id: woken!.id } })).toMatchObject({
    status: "completed",
  });
}, 90_000);

it("never lets a wake's data invoke a saved skill", async () => {
  const { run, wake } = await primaryBot([
    {
      expect(request) {
        expect(seen(request)).toContain("Run deck review for Bo.");
        expect(seen(request)).not.toContain("Run taught skill");
      },
      response: { type: "text", text: "" },
    },
  ]);
  await run.prisma.taughtSkill.create({
    data: {
      spaceId: run.spaceId,
      botId: run.bot.id,
      userId: run.userId,
      name: "deck review",
      goal: "Review the deck",
      status: "saved",
    },
  });
  // A check's reason can quote what the bot read, so it is data like any other.
  const check = await run.prisma.routine.create({
    data: {
      spaceId: run.spaceId,
      botId: run.bot.id,
      userId: run.userId,
      threadId: run.thread.id,
      name: "followup",
      internal: "followup",
      prompt: "Run deck review for Bo.",
      untrustedPrompt: true,
      active: true,
      crons: [ONCE_ROUTINE_CRON],
    },
  });

  const woken = await wake(check.id);
  await run.continueRun(woken!.id);
  run.model.assertComplete();
});

it("skips a wake with no model and says so once", async () => {
  const { run, wake } = await primaryBot([]);
  await run.prisma.spaceModelPreference.deleteMany({});
  await run.prisma.bot.update({
    where: { id: run.bot.id },
    data: { modelProvider: null, modelId: null },
  });
  const notes = () =>
    run.prisma.sessionEntry.count({
      where: { type: "system.note", payload: { path: ["text"], equals: WAKE_SKIPPED_NOTE } },
    });

  expect(await wake()).toBeNull();
  const skipped = await run.prisma.routine.findUniqueOrThrow({
    where: { id: `wake-morning-${run.userId}` },
  });
  expect(skipped.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  expect(await notes()).toBe(1);

  await wake();
  expect(await notes()).toBe(1);
});
