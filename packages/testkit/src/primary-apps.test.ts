import { syncWakeRoutines } from "@tangow/db";
import { afterEach, expect, it } from "vitest";
import { acmeApp } from "./draft-app.test-support.js";
import { latestCard } from "./index.js";
import type { ModelEmulatorRequest, ModelEmulatorStep } from "./model-emulator.js";
import { prepares } from "./model-emulator.js";
import { startWorkerRun } from "./worker-run-fixture.js";

// The guest shows the model `mcp__acme--acme-general__…` with its dashes as underscores.
const FIND = "mcp__acme__acme_general__acme_find_room";
// Its name reads like a lookup, but the app says it writes.
const STATUS = "mcp__acme__acme_general__acme_get_status";
const said = (request: ModelEmulatorRequest, text: string) =>
  expect(JSON.stringify(request.messages.at(-1))).toContain(text);

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const tool = (name: string, args: object, check?: (request: ModelEmulatorRequest) => void) => ({
  expect: check ?? (() => {}),
  response: { type: "tool" as const, id: name, name, arguments: args },
});

/** An interactive turn's end: a word to the person, then the recap. */
const reply = (check: (request: ModelEmulatorRequest) => void): ModelEmulatorStep[] => [
  { ...tool("message_user", { message: "Done." }, check) },
  {
    expect() {},
    response: {
      type: "text",
      text: JSON.stringify({ version: 1, results: ["Done"], references: [] }),
    },
  },
];

/**
 * The fixture's bot as its person's primary bot, in their personal space, with the Acme app
 * connected in a team space they belong to, "Acme · General", and given to no bot.
 */
async function primaryWithTeamApp(steps: ModelEmulatorStep[]) {
  const acme = acmeApp();
  const run = await startWorkerRun({ steps, computerScope: "none", tools: acme.connector });
  cleanups.push(() => run.close());
  const { prisma, userId } = run;
  await prisma.space.update({ where: { id: run.spaceId }, data: { isDefault: true } });
  await prisma.user.update({ where: { id: userId }, data: { primaryBotId: run.bot.id } });
  const joined = new Date();
  await prisma.organization.create({
    data: { id: "org-acme", name: "Acme", slug: "org-acme", createdAt: joined },
  });
  await prisma.space.create({
    data: { id: "general", organizationId: "org-acme", name: "General" },
  });
  await prisma.member.create({
    data: { id: "m-acme", organizationId: "org-acme", userId, role: "member", createdAt: joined },
  });
  await prisma.spaceMember.create({
    data: {
      id: "sm-acme",
      spaceId: "general",
      organizationId: "org-acme",
      userId,
      createdAt: joined,
    },
  });
  await acme.install(prisma, { spaceId: "general", userId }, []);
  return { acme, run };
}

it("reads a team space's app freely, and asks before it writes there until told always", async () => {
  const { acme, run } = await primaryWithTeamApp([
    tool(FIND, { query: "launch" }, (request) =>
      expect(request.tools?.map((offered) => offered.function.name)).toEqual(
        expect.arrayContaining([`mcp__tangow__${FIND}`, `mcp__tangow__${STATUS}`]),
      ),
    ),
    tool(STATUS, { room: "R0TEAM" }, (request) => said(request, "#launch")),
    // The card it asks with is a plain approval: no message to draft.
    prepares(),
    ...reply(() => {}),
    tool(STATUS, { room: "R1TEAM" }),
    ...reply((request) => said(request, "Delivered.")),
  ]);

  const first = await run.send("Check the launch room.");
  await run.continueRun(first);
  expect(acme.delivered).toEqual([]);
  const card = await latestCard(run.prisma, first);
  expect(card.block).toMatchObject({ approvalEffectId: expect.any(String) });
  expect(
    await run.events.answerRunInput({
      spaceId: run.spaceId,
      threadId: run.thread.id,
      runId: first,
      messageId: card.id,
      answeredByUserId: run.userId,
      answer: "always",
    }),
  ).toBe(true);
  await run.continueRun(first);
  // "Always" is the person's rule, kept in their personal space, on this space's copy of the tool.
  expect(
    await run.prisma.actionApprovalRule.findMany({
      select: { spaceId: true, effect: true, matchKind: true, matchValue: true },
    }),
  ).toEqual([
    {
      spaceId: run.spaceId,
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "mcp__acme--acme-general__acme_get_status",
    },
  ]);

  const second = await run.send("And the other room.");
  await run.continueRun(second);
  run.model.assertComplete();
  expect(acme.delivered.map(({ args }) => args.room)).toEqual(["R0TEAM", "R1TEAM"]);
  expect((await run.prisma.run.findUniqueOrThrow({ where: { id: second } })).status).toBe(
    "completed",
  );
});

it("refuses a write to a team space's app during a wake, even one the person always allows", async () => {
  const { acme, run } = await primaryWithTeamApp([
    tool(STATUS, { room: "R0TEAM" }),
    {
      expect: (request) => said(request, "a wake only reads"),
      response: { type: "text", text: "The launch room needs a look." },
    },
  ]);
  const { prisma, userId } = run;
  await prisma.actionApprovalRule.create({
    data: {
      spaceId: run.spaceId,
      createdByUserId: userId,
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "mcp__acme--acme-general__acme_get_status",
    },
  });
  await prisma.user.update({ where: { id: userId }, data: { timezone: "Europe/Paris" } });
  await syncWakeRoutines(prisma, userId);
  const routineId = `wake-morning-${userId}`;
  const dueAt = new Date(Date.now() - 1_000);
  await prisma.routine.update({ where: { id: routineId }, data: { nextRunAt: dueAt } });
  await run.wakeRoutine(routineId, dueAt);
  await run.continueRun((await prisma.run.findFirstOrThrow({ where: { routineId } })).id);

  run.model.assertComplete();
  expect(acme.delivered).toEqual([]);
});
