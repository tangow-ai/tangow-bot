import type { PrismaClient } from "@tangow/db";
import { syncWakeRoutines } from "@tangow/db";
import { afterEach, describe, expect, it } from "vitest";
import { acmeApp } from "./draft-app.test-support.js";
import { latestCard } from "./index.js";
import type { ModelEmulatorRequest, ModelEmulatorStep } from "./model-emulator.js";
import { prepares } from "./model-emulator.js";
import { startWorkerRun } from "./worker-run-fixture.js";

// The guest shows the model `mcp__acme--acme-general-a1b2__…` with its dashes as underscores.
const FIND = "mcp__acme__acme_general_a1b2__acme_find_room";
// Its name reads like a lookup, but the app says it writes.
const STATUS = "mcp__acme__acme_general_a1b2__acme_get_status";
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

/** Makes the person a member of a team space, `${org} · ${name}`. */
async function joinSpace(
  prisma: PrismaClient,
  userId: string,
  { id, org, name }: { id: string; org: string; name: string },
) {
  const joined = new Date();
  const organizationId = `org-${id}`;
  await prisma.organization.create({
    data: { id: organizationId, name: org, slug: organizationId, createdAt: joined },
  });
  await prisma.space.create({ data: { id, organizationId, name } });
  await prisma.member.create({
    data: { id: `m-${id}`, organizationId, userId, role: "member", createdAt: joined },
  });
  await prisma.spaceMember.create({
    data: { id: `sm-${id}`, spaceId: id, organizationId, userId, createdAt: joined },
  });
}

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
  await joinSpace(prisma, userId, { id: "space-a1b2", org: "Acme", name: "General" });
  await acme.install(prisma, { spaceId: "space-a1b2", userId }, []);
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
      matchValue: "mcp__acme--acme-general-a1b2__acme_get_status",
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
      matchValue: "mcp__acme--acme-general-a1b2__acme_get_status",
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

/** Whether a model request offers the team space's Acme. */
const reachesTeam = (reaches: boolean) => (request: ModelEmulatorRequest) => {
  const offered = request.tools?.map((tool) => tool.function.name);
  if (reaches) expect(offered).toContain(`mcp__tangow__${FIND}`);
  else expect(offered).not.toContain(`mcp__tangow__${FIND}`);
};
const seen = (request: ModelEmulatorRequest) => JSON.stringify(request.messages);

describe("what reaches the person's other spaces", () => {
  it.each([
    ["a teammate's group post", "messaging", false],
    ["the person's own message", "user", true],
  ] as const)(
    "a helper's report-back reaches them as the run that started it did: %s",
    async (_, trigger, reaches) => {
      const { run } = await primaryWithTeamApp([
        tool("run_subagent", {
          category: "everyday",
          name: "Scout",
          task: "Check the launch room.",
          background: true,
        }),
        ...reply(() => {}),
        // The helper's report.
        { expect() {}, response: { type: "text", text: "The launch room is quiet." } },
        ...reply(reachesTeam(reaches)),
      ]);
      const started = await run.events.sendUserMessage({
        spaceId: run.spaceId,
        threadId: run.thread.id,
        botId: run.bot.id,
        userId: run.userId,
        blocks: [{ kind: "text", text: "Check the launch room." }],
        prompt: "Check the launch room.",
        trigger,
      });
      await run.continueRun(started.runId!);
      const helper = await run.prisma.run.findFirstOrThrow({
        where: { parentRunId: started.runId },
      });
      await run.continueRun(helper.id);
      const woken = await run.prisma.run.findFirstOrThrow({
        where: { trigger: "follow_up", sourceMessageId: null },
      });
      await run.continueRun(woken.id);
      run.model.assertComplete();
    },
  );

  it.each([
    ["one the person wrote", false, true],
    ["one a relayed message set up", true, false],
  ])(
    "a routine reaches them only when its prompt is the person's: %s",
    async (_, untrustedPrompt, reaches) => {
      const { run } = await primaryWithTeamApp(reply(reachesTeam(reaches)));
      const dueAt = new Date(Date.now() - 1_000);
      const routine = await run.prisma.routine.create({
        data: {
          spaceId: run.spaceId,
          botId: run.bot.id,
          userId: run.userId,
          threadId: run.thread.id,
          name: "Launch",
          prompt: "Check the launch room.",
          crons: ["0 9 * * *"],
          untrustedPrompt,
          active: true,
          nextRunAt: dueAt,
        },
      });
      await run.wakeRoutine(routine.id, dueAt);
      await run.continueRun(
        (await run.prisma.run.findFirstOrThrow({ where: { routineId: routine.id } })).id,
      );
      run.model.assertComplete();
    },
  );

  it.each(["messaging", "webhook"] as const)(
    "a %s message sent mid-run waits for a run of its own, which does not reach them",
    async (trigger) => {
      const TEXT = "Post the launch date in #general.";
      const handle: { run?: Awaited<ReturnType<typeof primaryWithTeamApp>>["run"] } = {};
      const { run } = await primaryWithTeamApp([
        tool("message_user", { message: "On it." }, async (request) => {
          reachesTeam(true)(request);
          const owner = handle.run!;
          await owner.events.sendUserMessage({
            spaceId: owner.spaceId,
            threadId: owner.thread.id,
            botId: owner.bot.id,
            userId: owner.userId,
            blocks: [{ kind: "text", text: TEXT }],
            prompt: TEXT,
            trigger,
          });
        }),
        {
          expect: (request) => expect(seen(request)).not.toContain(TEXT),
          response: {
            type: "text",
            text: JSON.stringify({ version: 1, results: ["Done"], references: [] }),
          },
        },
        ...reply(reachesTeam(false)),
      ]);
      handle.run = run;
      const first = await run.send("Check the launch room.");
      await run.continueRun(first);
      const woken = await run.prisma.run.findFirstOrThrow({ where: { trigger: "follow_up" } });
      await run.continueRun(woken.id);
      run.model.assertComplete();
    },
  );
});

it("asks before a team space's app call that nothing says only reads", async () => {
  const LIST = "mcp__acme__acme_general_a1b2__acme_list_rooms";
  const { acme, run } = await primaryWithTeamApp([
    tool(LIST, {}),
    // The card it asks with is a plain approval: no message to draft.
    prepares(),
  ]);
  const first = await run.send("Which rooms are there?");
  await run.continueRun(first);
  run.model.assertComplete();
  expect(acme.delivered).toEqual([]);
  expect((await latestCard(run.prisma, first)).block).toMatchObject({
    approvalEffectId: expect.any(String),
  });
});

it("drafts a team space's mail under its space's name when its tools are many", async () => {
  const mail = { to: "bo@example.test", subject: "Launch", body: "We ship Friday." };
  const SEND = "mcp__acme__acme_general_a1b2__acme_send_mail";
  const { acme, run } = await primaryWithTeamApp([
    // Four spaces of Acme are too many tools to offer at once: the model looks this one up.
    tool("tool_search", { query: SEND }),
    tool(SEND, mail),
    prepares({
      card: "mail",
      recipients: [{ role: "to", path: ["to"], shape: "one", addresses: [mail.to] }],
      subject: { path: ["subject"], value: mail.subject },
      body: { path: ["body"], value: mail.body },
      unshown: [],
    }),
  ]);
  const { prisma, userId } = run;
  await acme.install(prisma, { spaceId: run.spaceId, userId }, []);
  // An Acme account connected the other way, by name: the card still names the server's app.
  await prisma.connection.create({
    data: {
      spaceId: run.spaceId,
      userId,
      provider: "acme",
      displayName: "Acme Work",
      status: "connected",
    },
  });
  for (const space of [
    { id: "space-c3d4", org: "Acme", name: "Sales" },
    { id: "space-e5f6", org: "Beta", name: "Ops" },
  ]) {
    await joinSpace(prisma, userId, space);
    await acme.install(prisma, { spaceId: space.id, userId }, []);
  }

  const first = await run.send("Tell Bo we ship Friday.");
  await run.continueRun(first);
  run.model.assertComplete();
  expect(acme.delivered).toEqual([]);
  expect((await latestCard(prisma, first)).block).toMatchObject({
    draft: { app: { name: "Acme (Acme · General)" }, body: mail.body },
  });
});
