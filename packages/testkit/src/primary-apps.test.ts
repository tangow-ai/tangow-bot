import type { PrismaClient } from "@tangow/db";
import { syncWakeRoutines } from "@tangow/db";
import { afterEach, expect, it } from "vitest";
import { acmeApp } from "./draft-app.test-support.js";
import { latestCard } from "./index.js";
import type { ModelEmulatorRequest, ModelEmulatorStep } from "./model-emulator.js";
import { prepares } from "./model-emulator.js";
import { startWorkerRun } from "./worker-run-fixture.js";

// A wake names a team space's Acme `mcp__acme--acme-general-a1b2__…`; the guest shows the model
// its dashes as underscores.
const TEAM_FIND = "mcp__acme__acme_general_a1b2__acme_find_room";
// Its name reads like a lookup, but the app says it writes.
const TEAM_STATUS = "mcp__acme__acme_general_a1b2__acme_get_status";
const said = (request: ModelEmulatorRequest, text: string) =>
  expect(JSON.stringify(request.messages.at(-1))).toContain(text);
const offered = (request: ModelEmulatorRequest) =>
  request.tools?.map((tool) => tool.function.name) ?? [];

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

/** Wakes the primary bot for its morning check-in, and runs the wake. */
async function wake(run: Awaited<ReturnType<typeof primaryWithTeamApp>>["run"]) {
  const { prisma, userId } = run;
  await prisma.user.update({ where: { id: userId }, data: { timezone: "Europe/Paris" } });
  await syncWakeRoutines(prisma, userId);
  const routineId = `wake-morning-${userId}`;
  const dueAt = new Date(Date.now() - 1_000);
  await prisma.routine.update({ where: { id: routineId }, data: { nextRunAt: dueAt } });
  await run.wakeRoutine(routineId, dueAt);
  const woken = await prisma.run.findFirstOrThrow({ where: { routineId } });
  await run.continueRun(woken.id);
  return woken.id;
}

/** A webhook's message left pending while the bot was busy, then continued on its own. */
async function webhookFollowUp(
  run: Awaited<ReturnType<typeof primaryWithTeamApp>>["run"],
  text: string,
) {
  const sent = await run.events.sendUserMessage({
    spaceId: run.spaceId,
    threadId: run.thread.id,
    botId: run.bot.id,
    userId: run.userId,
    blocks: [{ kind: "text", text }],
    prompt: text,
    trigger: "webhook",
    createRun: false,
  });
  const task = await run.prisma.task.create({
    data: {
      spaceId: run.spaceId,
      botId: run.bot.id,
      threadId: run.thread.id,
      userId: run.userId,
      prompt: text,
      status: "queued",
    },
  });
  const followUp = await run.prisma.run.create({
    data: {
      spaceId: run.spaceId,
      botId: run.bot.id,
      threadId: run.thread.id,
      taskId: task.id,
      userId: run.userId,
      status: "queued",
      trigger: "follow_up",
      sourceMessageId: sent.messageId,
    },
  });
  return followUp.id;
}

it("reads a team space's app on that space's server during a wake, and writes nothing there", async () => {
  const { acme, run } = await primaryWithTeamApp([
    tool(TEAM_FIND, { query: "launch" }, (request) =>
      expect(offered(request)).toEqual(
        expect.arrayContaining([`mcp__tangow__${TEAM_FIND}`, `mcp__tangow__${TEAM_STATUS}`]),
      ),
    ),
    tool(TEAM_STATUS, { room: "R0TEAM" }, (request) => said(request, "#launch")),
    {
      expect: (request) => said(request, "a wake only reads"),
      response: { type: "text", text: "The launch room needs a look." },
    },
  ]);
  await wake(run);
  run.model.assertComplete();
  expect(acme.delivered).toEqual([]);
});

it("leaves a group post that arrives mid-wake for a run of its own, which keeps to the run space", async () => {
  const POST = "Post the launch date in #general.";
  const handle: { run?: Awaited<ReturnType<typeof primaryWithTeamApp>>["run"] } = {};
  const { run } = await primaryWithTeamApp([
    tool(TEAM_FIND, { query: "launch" }, async () => {
      const owner = handle.run!;
      await owner.events.sendUserMessage({
        spaceId: owner.spaceId,
        threadId: owner.thread.id,
        botId: owner.bot.id,
        userId: owner.userId,
        blocks: [{ kind: "text", text: POST }],
        prompt: POST,
        trigger: "messaging",
      });
    }),
    {
      expect: (request) => expect(JSON.stringify(request.messages)).not.toContain(POST),
      response: { type: "text", text: "The launch room is quiet." },
    },
    ...reply((request) => expect(offered(request).join(" ")).not.toContain("acme_general_a1b2")),
  ]);
  handle.run = run;
  await wake(run);
  const followUp = await run.prisma.run.findFirstOrThrow({ where: { trigger: "follow_up" } });
  await run.continueRun(followUp.id);
  run.model.assertComplete();
});

it.each([
  ["a group post relayed into its thread", "messaging"],
  ["another bot's message", "bot_message"],
  ["a webhook it follows up on", "webhook"],
] as const)(
  "keeps a run its person did not start to the run space's apps: %s",
  async (_, origin) => {
    const { run } = await primaryWithTeamApp(
      reply((request) => expect(offered(request).join(" ")).not.toContain("acme_general_a1b2")),
    );
    const message = {
      spaceId: run.spaceId,
      threadId: run.thread.id,
      botId: run.bot.id,
      userId: run.userId,
      blocks: [{ kind: "text" as const, text: "Check the launch room." }],
      prompt: "Check the launch room.",
    };
    const runId =
      origin === "webhook"
        ? await webhookFollowUp(run, message.prompt)
        : (await run.events.sendUserMessage({ ...message, trigger: origin })).runId!;
    await run.continueRun(runId);
    run.model.assertComplete();
  },
);

it("reads a team space's app in a conversation, and asks before each write there until told always in that space", async () => {
  // The personal space's Acme, under the same suffixed naming.
  const STATUS = "mcp__acme__personal__acme_get_status";
  const { acme, run } = await primaryWithTeamApp([
    tool(TEAM_FIND, { query: "launch" }, (request) =>
      expect(offered(request)).toEqual(
        expect.arrayContaining([`mcp__tangow__${TEAM_FIND}`, `mcp__tangow__${STATUS}`]),
      ),
    ),
    // A rule of the personal space covers its own Acme, never the team's.
    tool(STATUS, { room: "R0" }, (request) => said(request, "#launch")),
    tool(TEAM_STATUS, { room: "R1" }, (request) => said(request, "Delivered.")),
    // The card it asks with is a plain approval: no message to draft.
    prepares(),
    ...reply(() => {}),
    tool(TEAM_STATUS, { room: "R2" }),
    ...reply((request) => said(request, "Delivered.")),
  ]);
  const { prisma, userId } = run;
  await acme.install(prisma, { spaceId: run.spaceId, userId }, []);
  const personalRule = {
    spaceId: run.spaceId,
    effect: "always_allow",
    matchKind: "tool",
    matchValue: "mcp__acme__acme_get_status",
  };
  await prisma.actionApprovalRule.create({ data: { ...personalRule, createdByUserId: userId } });

  const first = await run.send("Check the launch room.");
  await run.continueRun(first);
  expect(acme.delivered.map(({ args }) => args.room)).toEqual(["R0"]);
  const card = await latestCard(prisma, first);
  expect(card.block).toMatchObject({ approvalEffectId: expect.any(String) });
  expect(
    await run.events.answerRunInput({
      spaceId: run.spaceId,
      threadId: run.thread.id,
      runId: first,
      messageId: card.id,
      answeredByUserId: userId,
      answer: "always",
    }),
  ).toBe(true);
  await run.continueRun(first);
  expect(
    await prisma.actionApprovalRule.findMany({
      select: { spaceId: true, effect: true, matchKind: true, matchValue: true },
      orderBy: { createdAt: "asc" },
    }),
  ).toEqual([personalRule, { ...personalRule, spaceId: "space-a1b2" }]);

  const second = await run.send("And the other room.");
  await run.continueRun(second);
  run.model.assertComplete();
  expect(acme.delivered.map(({ args }) => args.room)).toEqual(["R0", "R1", "R2"]);
});

it("asks before an app call of its person's that nothing says only reads", async () => {
  const { acme, run } = await primaryWithTeamApp([
    tool("mcp__acme__acme_general_a1b2__acme_list_rooms", {}),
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

it("drafts a team space's mail under its space's name in a wake with many tools", async () => {
  const mail = { to: "bo@example.test", subject: "Launch", body: "We ship Friday." };
  const SEND = "mcp__acme__acme_general_a1b2__acme_send_mail";
  const { acme, run } = await primaryWithTeamApp([
    // Four spaces of Acme are too many tools to offer at once: the model looks this one up.
    tool("tool_search", { query: SEND }),
    {
      expect() {},
      response: { type: "tool", id: SEND, text: "Bo needs the date.", name: SEND, arguments: mail },
    },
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

  const woken = await wake(run);
  run.model.assertComplete();
  expect(acme.delivered).toEqual([]);
  expect((await latestCard(prisma, woken)).block).toMatchObject({
    draft: { app: { name: "Acme (Acme · General)" }, body: mail.body },
  });
});

it.each([
  ["refuses a check a group post asks for", "messaging", false],
  ["schedules a check its person asks for", "user", true],
] as const)("%s", async (_, origin, scheduled) => {
  const ask = {
    at: new Date(Date.now() + 86_400_000).toISOString(),
    reason: "Read the launch room.",
  };
  const { run } = await primaryWithTeamApp([
    tool("wake_me_at", ask),
    ...reply((request) =>
      scheduled
        ? expect(JSON.stringify(request.messages)).not.toContain("Only the user can")
        : said(request, "Only the user can have you check back"),
    ),
  ]);
  const { runId } = await run.events.sendUserMessage({
    spaceId: run.spaceId,
    threadId: run.thread.id,
    botId: run.bot.id,
    userId: run.userId,
    blocks: [{ kind: "text", text: "Check back tomorrow." }],
    prompt: "Check back tomorrow.",
    trigger: origin,
  });
  await run.continueRun(runId!);
  run.model.assertComplete();
  expect(await run.prisma.routine.count({ where: { internal: "followup" } })).toBe(
    scheduled ? 1 : 0,
  );
});

it("keeps what a wake found from a run that may answer someone else, but not from its person", async () => {
  const FOUND = "The launch moved to Friday.";
  const unseen = (request: ModelEmulatorRequest) =>
    expect(JSON.stringify(request.messages)).not.toContain(FOUND);
  const { run } = await primaryWithTeamApp([
    { expect() {}, response: { type: "text", text: FOUND } },
    // A webhook's follow-up: neither its history nor search_runs reaches the wake.
    tool("search_runs", { query: "" }, unseen),
    ...reply((request) => {
      unseen(request);
      said(request, String.raw`\"items\":[]`);
    }),
    // The person's own message reads it.
    ...reply((request) => expect(JSON.stringify(request.messages)).toContain(FOUND)),
  ]);
  await wake(run);
  const message = {
    spaceId: run.spaceId,
    threadId: run.thread.id,
    botId: run.bot.id,
    userId: run.userId,
    blocks: [{ kind: "text" as const, text: "Any news on the launch?" }],
    prompt: "Any news on the launch?",
  };
  await run.continueRun(await webhookFollowUp(run, message.prompt));
  const { runId } = await run.events.sendUserMessage({ ...message, trigger: "user" });
  await run.continueRun(runId!);
  run.model.assertComplete();
});
