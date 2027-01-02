import type { AgentRuntime } from "@tangow/adapter-kit";
import {
  CapturingNotificationProvider,
  LocalArtifactStore,
  localIso,
  WAKE_SKIPPED_NOTE,
  writeSkillLines,
} from "@tangow/adapters";
import { ONCE_ROUTINE_CRON } from "@tangow/core";
import {
  appendSessionEntryInTransaction,
  createGroupInTransaction,
  createGroupRepos,
  createThreadMessageInTransaction,
  dismissProposalWithTextInTransaction,
  syncWakeRoutines,
} from "@tangow/db";
import { afterEach, expect, it, vi } from "vitest";
import { acmeApp } from "./draft-app.test-support.js";
import { latestCard } from "./index.js";
import type { ModelEmulatorRequest, ModelEmulatorStep } from "./model-emulator.js";
import { prepares } from "./model-emulator.js";
import { afterPrivateText, startWorkerRun } from "./worker-run-fixture.js";

// The guest shows the model `mcp__acme--personal__…` with its dashes as underscores.
const SEND = "mcp__acme__personal__acme_send_mail";
const draft = { to: "bo@example.test", subject: "Deck", body: "Here it is." };
const MESSAGE = "Bo needs the deck before noon.";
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

const introduction: ModelEmulatorStep = {
  expect() {},
  response: { type: "tool", id: "intro", name: "message_user", arguments: { message: MESSAGE } },
};

const sendsDraft = (second?: typeof draft): ModelEmulatorStep[] => [
  introduction,
  {
    expect() {},
    response: {
      type: "tool",
      id: "send",
      name: SEND,
      arguments: draft,
      siblings: second && [{ id: "second", name: SEND, arguments: second }],
    },
  },
  prepares({
    card: "mail",
    recipients: [{ role: "to", path: ["to"], shape: "one", addresses: [draft.to] }],
    subject: { path: ["subject"], value: draft.subject },
    body: { path: ["body"], value: draft.body },
    unshown: [],
  }),
];

/** The fixture's bot as its person's primary bot, with its wakes set up in Paris time. */
async function primaryBot(
  steps: Parameters<typeof startWorkerRun>[0]["steps"],
  options: {
    tools?: object;
    computer?: boolean;
    runtime?: AgentRuntime;
    protocol?: "anthropic";
    secrets?: string[];
    databaseUrl?: string;
  } = {},
) {
  const notifications = new CapturingNotificationProvider();
  const run = await startWorkerRun({
    steps,
    protocol: options.protocol,
    secrets: options.secrets,
    databaseUrl: options.databaseUrl,
    computerScope: options.computer ? "dedicated" : "none",
    ...(options.tools ? { tools: options.tools as never } : {}),
    ...(options.runtime ? { runtime: () => options.runtime! } : {}),
    notifications,
  });
  cleanups.push(() => run.close());
  await run.prisma.bot.update({ where: { id: run.bot.id }, data: { notifyOnFinish: true } });
  // A primary bot lives in its person's personal space.
  await run.prisma.space.update({ where: { id: run.spaceId }, data: { isDefault: true } });
  await run.prisma.user.update({
    where: { id: run.userId },
    data: { primaryBotId: run.bot.id, timezone: "Europe/Paris" },
  });
  await syncWakeRoutines(run.prisma, run.userId);
  const dueAt = new Date(Date.now() - 1_000);
  const wake = async (routineId = `wake-morning-${run.userId}`) => {
    await run.prisma.routine.update({ where: { id: routineId }, data: { nextRunAt: dueAt } });
    await run.wakeRoutine(routineId, dueAt);
    return run.prisma.run.findFirst({ where: { routineId, status: "queued" } });
  };
  /** Answers the wake's pending draft card the way the person taps it. */
  const answer = async (runId: string, choice: "allow" | "deny") => {
    const card = await latestCard(run.prisma, runId);
    expect(
      await run.events.answerRunInput({
        spaceId: run.spaceId,
        threadId: run.thread.id,
        runId,
        messageId: card.id,
        answeredByUserId: run.userId,
        answer: choice,
      }),
    ).toBe(true);
  };
  /** What the person reads in the wake's thread: its messages' text. */
  const shown = async (runId: string) =>
    (
      await run.prisma.sessionEntry.findMany({
        where: { runId, type: "assistant.text" },
        orderBy: { seq: "asc" },
      })
    ).map((entry) => JSON.stringify(entry.payload));
  return { run, wake, pushes: notifications.sent, answer, shown };
}

it("gives only the morning model the other private bot’s memories in a single space", async () => {
  const fact = "Keep the previews private.";
  const prior = "Should the editing schedule change?";
  const { run, wake } = await primaryBot(
    [
      { expect() {}, response: { type: "text", text: prior } },
      {
        expect(request) {
          expect(seen(request)).toContain(fact);
          expect(seen(request)).not.toContain("home_widget");
          expect(offered(request).filter((name) => name.includes("home_widget"))).toEqual([]);
          expect(seen(request)).not.toContain("Local diary");
          expect(seen(request)).toMatch(
            /<previous_wakes>.*Should the editing schedule change.*<\/previous_wakes>/,
          );
          expect(seen(request)).toContain("Never raise it twice.");
        },
        response: { type: "text", text: "" },
      },
      {
        expect(request) {
          expect(seen(request)).not.toContain(fact);
          expect(seen(request)).not.toContain(prior);
          expect(seen(request)).not.toContain("Never raise it twice.");
        },
        response: { type: "text", text: "" },
      },
    ],
    {
      protocol: "anthropic",
      databaseUrl: process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined,
    },
  );
  const { prisma, userId, spaceId } = run;
  const earlier = await wake(`wake-evening-${userId}`);
  await run.continueRun(earlier!.id);
  const createdAt = new Date(Date.now() - 3 * 86400000);
  await prisma.run.update({ where: { id: earlier!.id }, data: { createdAt } });
  await prisma.sessionEntry.updateMany({ where: { runId: earlier!.id }, data: { createdAt } });
  for (const [name, text] of [
    ["Archive", fact],
    ["Diary", "Local diary"],
  ] as const) {
    const bot = await prisma.bot.create({
      data: {
        name,
        spaceId,
        userId,
        color: "blue",
        ...(name === "Diary" ? { modelProvider: "local", modelId: "local" } : {}),
      },
    });
    await prisma.memory.create({ data: { id: name, userId, spaceId, botId: bot.id, text } });
  }
  const morning = await wake();
  const task = await prisma.task.findUniqueOrThrow({ where: { id: morning!.taskId } });
  expect(task.prompt).not.toContain(fact);
  await run.continueRun(morning!.id);
  const midday = await wake(`wake-midday-${userId}`);
  await run.continueRun(midday!.id);
  run.model.assertComplete();
}, 60_000);

it("keeps a cleared check-in out of the next morning's stored prompt", async () => {
  const { run, wake, shown } = await primaryBot([
    { expect() {}, response: { type: "text", text: MESSAGE } },
  ]);
  const { userId, spaceId, bot, thread } = run;
  const evening = await wake(`wake-evening-${userId}`);
  await run.continueRun(evening!.id);
  expect((await shown(evening!.id)).join("")).toContain(MESSAGE);
  await run.events.clearThread({ userId, spaceId, botId: bot.id, threadId: thread.id });
  const morning = await wake();
  const task = await run.prisma.task.findUniqueOrThrow({ where: { id: morning!.taskId } });
  expect(task.prompt).not.toContain(MESSAGE);
}, 60_000);

it("keeps other spaces' memories out of a local-only primary model's morning", async () => {
  const fact = "Keep the previews private.";
  // The default worker model uses a loopback OpenAI-compatible endpoint.
  const { run, wake } = await primaryBot([
    {
      expect(request) {
        expect(seen(request)).toContain("It is the start of Worker's day.");
        expect(seen(request)).not.toContain(fact);
      },
      response: { type: "text", text: "" },
    },
  ]);
  const { prisma, userId } = run;
  const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: run.spaceId } });
  const spaceId = "archive";
  await prisma.space.create({ data: { id: spaceId, organizationId, name: "Archive" } });
  await prisma.spaceMember.create({
    data: { id: "member", organizationId, spaceId, userId, createdAt: new Date() },
  });
  await prisma.memory.create({ data: { id: "preview", userId, spaceId, text: fact } });
  const morning = await wake();
  await run.continueRun(morning!.id);
  run.model.assertComplete();
}, 60_000);

it("shows the kept check-in once when the bot skips the draft and ends with NO_REPLY", async () => {
  const { run, wake, shown, pushes } = await primaryBot([
    introduction,
    { expect() {}, response: { type: "text", text: "NO_REPLY" } },
  ]);
  const woken = await wake();
  await run.continueRun(woken!.id);
  run.model.assertComplete();
  expect(await shown(woken!.id)).toEqual([expect.stringContaining(MESSAGE)]);
  expect(pushes.map((push) => push.body)).toEqual([MESSAGE]);
});

it("shows one message and one draft when a wake calls two sends in parallel", async () => {
  const acme = acmeApp();
  const { run, wake, shown, pushes } = await primaryBot(
    sendsDraft({ ...draft, to: "team@example.test" }),
    { tools: acme.connector },
  );
  await acme.install(run.prisma, run, []);
  const { id: runId } = (await wake())!;
  await run.continueRun(runId);

  expect(await shown(runId)).toEqual([expect.stringContaining(MESSAGE)]);
  expect(
    (await run.runEntries(runId)).filter((entry) => entry.type === "effect.requested"),
  ).toHaveLength(1);
  expect(pushes.map((push) => push.body)).toEqual([MESSAGE]);
  expect(await run.prisma.externalEffect.findMany({ where: { runId } })).toMatchObject([
    { status: "intended", draft: expect.any(Object) },
  ]);
  expect(acme.delivered).toEqual([]);
  run.model.assertComplete();
}, 60_000);

it("silently sets, keeps and clears the widget on wakes, then corrects a bad drawing in chat", async () => {
  const name = "set_home_widget";
  const layout = { tree: { type: "text", value: "Platform 17" } };
  const at = new Date(Date.now() + 3600000).toISOString();
  const input = {
    layout,
    summary: "Train & bus",
    expires_at: IN_TWO_DAYS,
    later: [{ at, layout, summary: "Bus > station" }],
  };
  const quiet: ModelEmulatorStep = { expect() {}, response: { type: "text", text: "NO_REPLY" } };
  const empty = (request: ModelEmulatorRequest) => {
    expect(offered(request)).toContain(name);
    expect(seen(request)).toContain("<home_widget>empty</home_widget>");
  };
  const { run, wake, shown, pushes } = await primaryBot([
    {
      expect(request) {
        empty(request);
        expect(offered(request)).toContain("list_home_widgets");
        expect(offered(request)).toContain("save_home_widget");
        expect(offered(request)).not.toContain("delete_home_widget");
      },
      response: {
        type: "tool",
        name: "save_home_widget",
        id: "new",
        arguments: { ...input, title: "Travel" },
      },
    },
    {
      expect: (request) => said(request, "existing widget"),
      response: { type: "tool", name, id: "set", arguments: input },
    },
    quiet,
    {
      expect(request) {
        const block = seen(request).split("<home_widget>").at(-1)?.split("</home_widget>")[0];
        expect(block).toContain("Train &amp; bus");
        // The person's clock, not UTC: a late frame must show their own date.
        expect(block).toContain(`Expires: ${localIso(new Date(IN_TWO_DAYS), "Europe/Paris")}`);
        expect(block).toContain(`${localIso(new Date(at), "Europe/Paris")}: Bus &gt; station`);
        expect(block).not.toContain("Platform 17");
      },
      response: { type: "text", text: "" },
    },
    { expect() {}, response: { type: "tool", name, id: "clear", arguments: { layout: null } } },
    quiet,
    {
      expect: empty,
      response: {
        type: "tool",
        name,
        id: "bad",
        arguments: {
          ...input,
          layout: { tree: { type: "path", d: "broken" } },
        },
      },
    },
    {
      expect: (request) => said(request, "layout.tree.d"),
      response: { type: "tool", name, id: "fixed", arguments: input },
    },
    {
      expect: (request) => said(request, "sees this drawing"),
      response: { type: "text", text: "Done" },
    },
    afterPrivateText,
    { expect() {}, response: { type: "tool", name, id: "unseen", arguments: input } },
    {
      expect: (request) => expect(JSON.stringify(request.messages.at(-1))).not.toContain("sees"),
      response: { type: "text", text: "Done" },
    },
    afterPrivateText,
  ]);
  await run.prisma.homeWidget.create({ data: { userId: run.userId, defaultOf: run.userId } });
  const versions = () => run.prisma.homeWidgetVersion.findMany({ orderBy: { id: "asc" } });
  for (const kind of ["morning", "midday", "evening"]) {
    const { id } = (await wake(`wake-${kind}-${run.userId}`))!;
    await run.continueRun(id);
    expect(await shown(id)).toEqual([]);
  }
  expect(pushes).toEqual([]);
  expect(await versions()).toMatchObject([
    { input, summary: input.summary },
    { input: { layout: null }, frames: [], expiresAt: null },
  ]);
  // An "ask first" rule never pauses the widget: nothing leaves the person's own phone.
  await run.prisma.actionApprovalRule.create({
    data: {
      spaceId: run.spaceId,
      createdByUserId: run.userId,
      effect: "require_approval",
      matchKind: "tool",
      matchValue: name,
    },
  });
  const asked = await run.send("Show my departure again.");
  await run.continueRun(asked);
  expect((await versions()).slice(2)).toMatchObject([{ input }]);
  // In a chat the drawing shows in the conversation, once, and only when it was saved.
  const artifact = await run.prisma.artifact.findFirstOrThrow({ where: { isWidget: true } });
  const { id: homeWidgetId } = await run.prisma.homeWidget.findFirstOrThrow();
  const block = {
    kind: "widget",
    title: input.summary,
    artifactId: artifact.id,
    homeWidgetId,
    homeWidgetVersionId: String((await versions())[2]!.id),
  };
  expect((await shown(asked)).filter((entry) => entry.includes('"widget"'))).toEqual([
    expect.stringContaining(JSON.stringify(block)),
  ]);
  // The Library lists what a run made, and this picture belongs to the message alone.
  expect(artifact.runId).toBeNull();

  // Losing the picture does not lose the widget.
  vi.spyOn(LocalArtifactStore.prototype, "put").mockRejectedValueOnce(new Error("disk full"));
  const unseen = await run.send("Again.");
  await run.continueRun(unseen);
  run.model.assertComplete();
  expect(await versions()).toHaveLength(4);
  expect((await shown(unseen)).join()).not.toContain('"widget"');
}, 60_000);

it("records a widget deletion under the bot's reply only once", async () => {
  let id: string;
  const { run } = await primaryBot([
    {
      expect() {},
      response: () => ({
        type: "tool",
        name: "delete_home_widget",
        id: "delete",
        arguments: { id },
      }),
    },
    {
      expect: (request) => said(request, "Train"),
      response: { type: "tool", id: "say", name: "message_user", arguments: { message: "Done." } },
    },
    { expect() {}, response: { type: "text", text: "" } },
  ]);
  const { prisma, userId, spaceId, bot } = run;
  await prisma.homeWidget.create({ data: { userId, defaultOf: userId } });
  ({ id } = await prisma.homeWidget.create({
    data: { userId, spaceId, botId: bot.id, title: "Train" },
  }));
  const runId = await run.send("Delete my Train widget.");
  await run.continueRun(runId);
  run.model.assertComplete();
  const entries = () =>
    prisma.sessionEntry.findMany({
      where: {
        runId,
        type: { in: ["assistant.text", "home_widget.deleted"] },
        session: { kind: "thread" },
      },
      orderBy: { seq: "asc" },
    });
  const first = await entries();
  expect(first).toMatchObject([
    { type: "assistant.text", payload: { blocks: [{ text: "Done." }] } },
    { type: "home_widget.deleted", payload: { title: "Train" } },
  ]);
  await writeSkillLines(
    { prisma, events: run.events, sessionLog: { append: appendSessionEntryInTransaction } },
    runId,
  );
  expect(await entries()).toEqual(first);
}, 60_000);

it("shows a group the widgets that belong to it, never one of the person's own", async () => {
  let id: string;
  const save = (input: Record<string, unknown>): ModelEmulatorStep["response"] => ({
    type: "tool",
    name: "save_home_widget",
    id: input.id ? "change" : "create",
    arguments: {
      summary: "Total",
      expires_at: IN_TWO_DAYS,
      layout: { tree: { type: "text", value: "1 510 €" } },
      ...input,
    },
  });
  const { run } = await primaryBot([
    { expect() {}, response: () => save({ id }) },
    {
      expect: (request) => expect(JSON.stringify(request.messages.at(-1))).not.toContain("sees"),
      response: () => save({ title: "Trip" }),
    },
    {
      expect: (request) => said(request, "sees this drawing"),
      response: { type: "text", text: "Done" },
    },
    afterPrivateText,
  ]);
  const { prisma, userId, spaceId, bot } = run;
  await prisma.homeWidget.create({ data: { userId, defaultOf: userId } });
  ({ id } = await prisma.homeWidget.create({
    data: { userId, spaceId, botId: bot.id, title: "Money" },
  }));
  const group = await prisma.$transaction((tx) =>
    createGroupInTransaction(tx, { userId, spaceId }, { name: "Family", botIds: [bot.id] }),
  );
  const { runId } = await run.events.sendUserMessage({
    spaceId,
    userId,
    threadId: group.thread!.id,
    botId: bot.id,
    blocks: [{ kind: "text", text: "Update both widgets." }],
    prompt: "Update both widgets.",
    trigger: "user",
  });
  await run.continueRun(runId!);
  run.model.assertComplete();
  expect(await prisma.homeWidgetVersion.count()).toBe(2);
  expect(await prisma.artifact.findMany({ where: { isWidget: true } })).toMatchObject([
    { name: "trip.html", groupId: group.id },
  ]);
}, 60_000);

it("shows only the group's own deletion in its conversation and preview", async () => {
  const remove = (id: string): ModelEmulatorStep => ({
    expect() {},
    response: { type: "tool", name: "delete_home_widget", id, arguments: { id } },
  });
  const { run } = await primaryBot([
    remove("shared"),
    remove("personal"),
    {
      expect() {},
      response: { type: "tool", id: "say", name: "message_user", arguments: { message: "Done." } },
    },
    { expect() {}, response: { type: "text", text: "" } },
  ]);
  const { prisma, userId, spaceId, bot } = run;
  const actor = { userId, spaceId, email: "owner@example.test", isDeploymentOwner: false };
  const group = await prisma.$transaction((tx) =>
    createGroupInTransaction(tx, actor, { name: "Family", botIds: [bot.id] }),
  );
  const owner = { userId, spaceId, botId: bot.id };
  await prisma.homeWidget.createMany({
    data: [
      { userId, defaultOf: userId },
      { ...owner, id: "shared", title: "Trip", groupId: group.id },
      { ...owner, id: "personal", title: "Money" },
    ],
  });
  const prompt = "Delete both widgets.";
  const { runId } = await run.events.sendUserMessage({
    ...owner,
    threadId: group.thread!.id,
    blocks: [{ kind: "text", text: prompt }],
    prompt,
    trigger: "user",
  });
  await run.continueRun(runId!);
  run.model.assertComplete();
  expect(await prisma.homeWidget.count({ where: { defaultOf: null } })).toBe(0);
  expect(await createGroupRepos(prisma).listGroups(actor)).toMatchObject([
    { preview: "Widget deleted · Trip" },
  ]);
  expect(
    await prisma.sessionEntry.findMany({ where: { runId, type: "home_widget.deleted" } }),
  ).toMatchObject([{ payload: { title: "Trip" } }]);
}, 60_000);

it("lets a personal routine create a widget without approval and a wake update it silently", async () => {
  let id: string;
  const { run, wake, shown } = await primaryBot([
    {
      expect(request) {
        expect(offered(request)).not.toContain("delete_home_widget");
      },
      response: {
        type: "tool",
        name: "save_home_widget",
        id: "create",
        arguments: {
          title: "Plants & trees",
          summary: "Water tomorrow",
          expires_at: IN_TWO_DAYS,
          layout: { tree: { type: "text", value: "Basil" } },
        },
      },
    },
    {
      expect: (request) => said(request, "Edit Widget"),
      response: { type: "tool", name: "list_home_widgets", id: "list", arguments: {} },
    },
    { expect: (request) => said(request, "Plants"), response: { type: "text", text: "NO_REPLY" } },
    {
      expect: (request) =>
        expect(seen(request)).toContain(`Other widgets: Plants &amp; trees (${id})`),
      response: () => ({
        type: "tool",
        name: "save_home_widget",
        id: "update",
        arguments: {
          id,
          summary: "Water today",
          expires_at: IN_TWO_DAYS,
          layout: { tree: { type: "text", value: "Basil" } },
        },
      }),
    },
    { expect() {}, response: { type: "text", text: "NO_REPLY" } },
  ]);
  const { prisma, userId, spaceId } = run;
  await prisma.homeWidget.create({ data: { userId, defaultOf: userId } });
  await prisma.actionApprovalRule.createMany({
    data: ["save_home_widget", "list_home_widgets"].map((matchValue) => ({
      spaceId,
      createdByUserId: userId,
      effect: "require_approval",
      matchKind: "tool",
      matchValue,
    })),
  });
  const routine = await prisma.routine.create({
    data: {
      spaceId,
      userId,
      botId: run.bot.id,
      threadId: run.thread.id,
      name: "Plants",
      prompt: "Track the plants",
      active: true,
      crons: [ONCE_ROUTINE_CRON],
    },
  });
  const created = (await wake(routine.id))!;
  await run.continueRun(created.id);
  expect(await shown(created.id)).toEqual([]);
  id = (await prisma.homeWidget.findFirstOrThrow({ where: { userId, title: "Plants & trees" } }))
    .id;
  const check = (await wake())!;
  await run.continueRun(check.id);
  run.model.assertComplete();
  expect(await shown(check.id)).toEqual([]);
  expect(
    await prisma.homeWidget.findUnique({
      where: { id },
      include: { versions: { orderBy: { id: "asc" } } },
    }),
  ).toMatchObject({
    title: "Plants & trees",
    versions: [{ summary: "Water tomorrow" }, { summary: "Water today" }],
  });
}, 60_000);

it("shows a wake's message, then its one draft card, and refuses every other write", async () => {
  const acme = acmeApp();
  const { run, wake, pushes, answer, shown } = await primaryBot(
    [
      {
        expect(request) {
          expect(seen(request)).toContain("It is the start of Worker's day.");
          expect(seen(request)).not.toContain("call mcp__tangow__remember first.");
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
          name: "mcp__acme__personal__acme_post_update",
          arguments: { room: "R0TEAM", text: "Morning." },
        },
      },
      {
        expect: (request) => said(request, "a wake only reads"),
        // Its name reads like a lookup, but the app says it writes.
        response: {
          type: "tool",
          id: "status",
          name: "mcp__acme__personal__acme_get_status",
          arguments: { room: "R0TEAM" },
        },
      },
      {
        expect: (request) => said(request, "acme_get_status changes something"),
        response: {
          type: "tool",
          id: "check",
          name: "wake_me_at",
          arguments: { at: IN_TWO_DAYS, reason: "See whether Bo replied." },
        },
      },
      {
        expect() {},
        // The guest reads on its own, so only its start tells the controller a call began.
        response: {
          type: "tool",
          id: "look",
          text: "Checking the file.",
          name: "read",
          arguments: { path: "notes.md" },
        },
      },
      {
        expect() {},
        // Narration cannot introduce a draft, even right before the send.
        response: {
          type: "tool",
          id: "bare-send",
          text: "Checking.",
          name: SEND,
          arguments: draft,
        },
      },
      {
        expect: (request) => said(request, "Call message_user"),
        response: {
          type: "tool",
          id: "first-intro",
          name: "message_user",
          arguments: { message: "Bo needs the deck." },
        },
      },
      {
        expect() {},
        response: {
          type: "tool",
          id: "unshowable",
          name: SEND,
          arguments: { ...draft, subject: "Deck, again" },
        },
      },
      prepares(),
      ...sendsDraft(),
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

  await answer(woken!.id, "allow");
  await run.continueRun(woken!.id);

  run.model.assertComplete();
  expect(acme.delivered.map(({ tool, args }) => [tool, args.to])).toEqual([
    ["mcp__acme__acme_send_mail", draft.to],
  ]);
  // The person reads one message, right before its card, and nothing after the draft is answered.
  expect(await shown(woken!.id)).toEqual([expect.stringContaining(MESSAGE)]);
  const message = await run.prisma.sessionEntry.findFirstOrThrow({
    where: { runId: woken!.id, type: "assistant.text" },
  });
  expect(
    await run.prisma.sessionEntry.count({ where: { id: card.id, seq: { gt: message.seq } } }),
  ).toBe(1);
  expect(pushes.map((push) => push.body)).toEqual([MESSAGE]);
  expect(await run.prisma.run.findUniqueOrThrow({ where: { id: woken!.id } })).toMatchObject({
    status: "completed",
  });
}, 90_000);

it("says nothing more once its draft is sent, even when the wake fails after", async () => {
  const acme = acmeApp();
  const { run, wake, pushes, answer, shown } = await primaryBot(
    [...sendsDraft(), { expect() {}, response: { type: "error", status: 400, message: "Bad" } }],
    { tools: acme.connector },
  );
  await acme.install(run.prisma, run, []);
  const woken = await wake();
  await run.continueRun(woken!.id);
  await answer(woken!.id, "allow");
  await run.continueRun(woken!.id);

  expect(acme.delivered).toHaveLength(1);
  expect(await shown(woken!.id)).toEqual([expect.stringContaining(MESSAGE)]);
  expect(pushes.map((push) => push.body)).toEqual([MESSAGE]);
  // The failure stays in the run's log.
  expect(await run.prisma.run.findUniqueOrThrow({ where: { id: woken!.id } })).toMatchObject({
    status: "failed",
  });
}, 60_000);

it("stops a wake stuck after its draft was sent without a word", async () => {
  // A worker restarts the loop guard on each call's start, so an in-process runtime trips it.
  const stuck: AgentRuntime = {
    describe: () => ({
      id: "fixture",
      contractVersion: "1",
      adapterVersion: "0",
      capabilities: { scripted: false, streaming: false },
    }),
    abort: async () => {},
    async *run() {
      for (let index = 0; index < 6; index++) {
        yield {
          type: "tool",
          name: "web_search",
          args: { query: "deck" },
          executionId: `${index}`,
        };
      }
      yield { type: "done" };
    },
  };
  const { run, wake, pushes, shown } = await primaryBot([], { runtime: stuck });
  const woken = await wake();
  await run.prisma.externalEffect.create({
    data: {
      spaceId: run.spaceId,
      runId: woken!.id,
      kind: SEND,
      idempotencyKey: "sent-draft",
      status: "completed",
      request: draft,
      draft: { path: ["body"], proposed: draft.body, state: "sent", at: new Date().toISOString() },
    },
  });
  await run.continueRun(woken!.id);

  expect(await shown(woken!.id)).toEqual([]);
  expect(pushes).toEqual([]);
  const finished = await run.prisma.sessionEntry.findFirstOrThrow({
    where: { runId: woken!.id, type: "routine.finished" },
  });
  expect(JSON.stringify(finished.payload)).toContain("I got stuck");
});

it("answers a question typed over its draft, and sends nothing", async () => {
  const acme = acmeApp();
  const { run, wake, shown } = await primaryBot(
    [
      ...sendsDraft(),
      {
        expect: (request) => expect(seen(request)).toContain("What deadline is this for?"),
        response: { type: "text", text: "Friday's board review." },
      },
    ],
    { tools: acme.connector },
  );
  await acme.install(run.prisma, run, []);
  const woken = await wake();
  await run.continueRun(woken!.id);

  // As the composer does: the typed message puts the draft away and steers the wake.
  await run.prisma.$transaction(async (tx) => {
    const putAway = await dismissProposalWithTextInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: run.thread.id,
      runId: woken!.id,
      userId: run.userId,
    });
    expect(putAway.outcome).toBe("dismissed");
    const message = await createThreadMessageInTransaction(tx, {
      threadId: run.thread.id,
      role: "user",
      blocks: [{ kind: "text", text: "What deadline is this for?" }],
    });
    await tx.steeringMessage.create({
      data: { messageId: message.id, botId: run.bot.id, userId: run.userId, runId: woken!.id },
    });
  });
  await run.continueRun(woken!.id);

  run.model.assertComplete();
  expect(acme.delivered).toEqual([]);
  expect(await shown(woken!.id)).toEqual([
    expect.stringContaining(MESSAGE),
    expect.stringContaining("Friday's board review."),
  ]);
}, 60_000);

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

it("queues a Pi Auto wake with only a category assignment", async () => {
  const { run, wake } = await primaryBot([]);
  const { spaceId, userId } = run;
  const preference = await run.prisma.spaceModelPreference.findFirstOrThrow();
  await run.prisma.spaceModelCategory.create({
    data: {
      spaceId,
      userId,
      category: "everyday",
      credentialId: preference.credentialId,
      modelId: preference.modelId!,
    },
  });
  await run.prisma.spaceModelPreference.deleteMany({});
  await run.prisma.spaceMember.update({
    where: { spaceId_userId: { spaceId, userId } },
    data: { modelAuto: true },
  });
  await run.prisma.bot.update({
    where: { id: run.bot.id },
    data: { modelProvider: null, modelId: null },
  });

  expect(await wake()).toMatchObject({ status: "queued", modelId: null });
});

it("shows the private primary bot journals only in the morning and observations also in chat and alone in a channel", async () => {
  const marker = "Tentative lab conflict";
  const note = "Reserve the hall";
  const secret = "fixture-canary<credential>";
  const step = (show: "both" | "observations" | "neither", text = ""): ModelEmulatorStep => ({
    expect(request) {
      expect(seen(request).includes(marker)).toBe(show !== "neither");
      expect(seen(request).includes(note)).toBe(show === "both");
      expect(seen(request)).not.toContain("fixture-canary");
    },
    response: { type: "text", text },
  });
  const { run, wake } = await primaryBot(
    [
      step("both"),
      step("neither"),
      step("neither"),
      step("observations", "OK"),
      afterPrivateText,
      step("observations"),
      step("neither"),
      step("neither", "OK"),
      afterPrivateText,
    ],
    { protocol: "anthropic", secrets: [secret] },
  );
  const { prisma, userId, spaceId } = run;
  const app = await prisma.mcpServer.create({
    data: { spaceId, userId, name: "Labs", slug: "labs", transport: "streamable_http" },
  });
  await prisma.user.update({ where: { id: userId }, data: { dreamOn: true } });
  await prisma.observation.create({ data: { id: "lab", userId, text: marker, seenIn: [app.id] } });
  await prisma.appJournal.create({
    data: {
      userId,
      appId: app.id,
      from: new Date(Date.now() - 86400000),
      to: new Date(),
      text: `${note} ${secret}`,
    },
  });
  const morning = await wake();
  await run.continueRun(morning!.id);
  expect(JSON.stringify(await run.runEntries(morning!.id))).not.toContain(note);
  await run.continueRun((await wake(`wake-evening-${userId}`))!.id);
  await run.continueRun((await wake(`wake-midday-${userId}`))!.id);
  await run.continueRun(await run.send("Anything I should revisit?"));
  const group = await prisma.$transaction((tx) =>
    createGroupInTransaction(tx, { userId, spaceId }, { name: "Workshop", botIds: [run.bot.id] }),
  );
  const groupTurn = await run.events.sendUserMessage({
    spaceId,
    userId,
    threadId: group.thread!.id,
    botId: run.bot.id,
    blocks: [{ kind: "text", text: "Any news?" }],
    prompt: "Any news?",
    trigger: "user",
  });
  await run.continueRun(groupTurn.runId!);
  const pending = await wake();
  await prisma.user.update({ where: { id: userId }, data: { primaryBotId: null } });
  await run.continueRun(pending!.id);
  await run.continueRun(await run.send("Check again"));
  run.model.assertComplete();
  for (const text of [marker, note]) {
    expect(await prisma.task.count({ where: { prompt: { contains: text } } })).toBe(0);
  }
}, 60000);
