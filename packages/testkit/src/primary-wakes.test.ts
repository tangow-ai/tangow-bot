import { WAKE_SKIPPED_NOTE } from "@tangow/adapters";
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

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

/** The fixture's bot as its person's primary bot, with its wakes set up in Paris time. */
async function primaryBot(steps: Parameters<typeof startWorkerRun>[0]["steps"], tools?: object) {
  const run = await startWorkerRun({
    steps,
    computerScope: "none",
    ...(tools ? { tools: tools as never } : {}),
  });
  cleanups.push(() => run.close());
  await run.prisma.user.update({
    where: { id: run.userId },
    data: { primaryBotId: run.bot.id, timezone: "Europe/Paris" },
  });
  await syncWakeRoutines(run.prisma, run.userId);
  const dueAt = new Date(Date.now() - 1_000);
  const morning = await run.prisma.routine.update({
    where: { id: `wake-morning-${run.userId}` },
    data: { nextRunAt: dueAt },
  });
  const wake = async () => {
    await run.wakeRoutine(morning.id, dueAt);
    return run.prisma.run.findFirst({ where: { routineId: morning.id } });
  };
  return { run, morning, wake };
}

it("shows a wake's message, then its one draft card, and refuses every other write", async () => {
  const acme = acmeApp();
  const draft = { to: "bo@example.test", subject: "Deck", body: "Here it is." };
  const { run, wake } = await primaryBot(
    [
      {
        expect(request) {
          expect(seen(request)).toContain("It is the start of Worker's day.");
          expect(offered(request)).toContain("wake_me_at");
          expect(offered(request)).not.toContain("schedule_create");
        },
        response: {
          type: "tool",
          id: "post",
          name: "mcp__acme__acme_post_update",
          arguments: { room: "R0TEAM", text: "Morning." },
        },
      },
      {
        expect(request) {
          expect(seen(request)).toContain("a wake only reads");
        },
        response: {
          type: "tool",
          id: "check",
          name: "wake_me_at",
          arguments: { at: IN_TWO_DAYS, reason: "See whether Bo replied." },
        },
      },
      {
        expect() {},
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
        expect(request) {
          expect(seen(request)).toContain("You already prepared a draft during this wake.");
        },
        response: { type: "text", text: "" },
      },
      // The harness asks once more after an empty reply that follows a refusal.
      { expect() {}, response: { type: "text", text: "" } },
    ],
    acme.connector,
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
  const message = await run.prisma.sessionEntry.findFirstOrThrow({
    where: { runId: woken!.id, type: "assistant.text" },
  });
  const card = await latestCard(run.prisma, woken!.id);
  expect(JSON.stringify(message.payload)).toContain("Bo needs the deck before noon.");
  expect(card.block).toMatchObject({ draft: { body: draft.body } });
  expect(
    await run.prisma.sessionEntry.count({ where: { id: card.id, seq: { gt: message.seq } } }),
  ).toBe(1);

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
}, 60_000);

it("skips a wake with no model and says so once", async () => {
  const { run, morning, wake } = await primaryBot([]);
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
  const skipped = await run.prisma.routine.findUniqueOrThrow({ where: { id: morning.id } });
  expect(skipped.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  expect(await notes()).toBe(1);

  const dueAgain = new Date(Date.now() - 500);
  await run.prisma.routine.update({ where: { id: morning.id }, data: { nextRunAt: dueAgain } });
  await run.wakeRoutine(morning.id, dueAgain);
  expect(await notes()).toBe(1);
});
