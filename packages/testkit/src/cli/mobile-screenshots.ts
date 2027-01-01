import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { serve } from "@hono/node-server";
import type { SessionEntryDraft } from "@tangow/adapter-kit";
import {
  ComposioEmulator,
  EmailEmulator,
  LocalArtifactStore,
  PiOAuthLogins,
  ThirdPartyConnectorEmulator,
} from "@tangow/adapters";
import type {
  EntryId,
  HomeWidgetFrame,
  MessageBlock,
  ReplyQuestion,
  SessionEntry,
  SessionId,
} from "@tangow/contracts";
import { HOME_WIDGET_FORMAT } from "@tangow/contracts";
import { channelCardBlock, messageBlockForArtifact, proposalKey } from "@tangow/core";
import { homeWidgetHtml, normalizeHomeWidget } from "@tangow/core/home-widget";
import type { PrismaClient } from "@tangow/db";
import {
  appendRunFinishedInTransaction,
  appendSessionEntryInTransaction,
  createBotMessageInTransaction,
  createThreadMessage,
  openRoutineSessionInTransaction,
} from "@tangow/db";
import mobile from "../../../../apps/mobile/app.json" with { type: "json" };
import { sessionCookieHeader } from "../index.js";
import { runProcess } from "./process.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const REPORT_DIR = path.join(ROOT, "test-report", "mobile-screenshots");
const DATA_DIR = path.join(ROOT, ".tmp", "mobile-screenshots-data");
const FLOW_DIR = path.join(ROOT, "apps", "mobile", ".maestro");
const EMAIL = "mobile-screenshots@example.test";
const PASSWORD = "test-password-123";
const API_PORT = 3110;
const DEVICE_CONTROL_PORT = 3111;
const HOST_API_URL = `http://127.0.0.1:${API_PORT}`;
const DEVICE_CONTROL_URL = `http://127.0.0.1:${DEVICE_CONTROL_PORT}`;
const EXPAND_NOTIFICATIONS_URL = `${DEVICE_CONTROL_URL}/expand-notifications`;
const API_URL_CONTROL = `${DEVICE_CONTROL_URL}/api`;
const WEB_ORIGIN = "https://tangow.example.com";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };

/** Capture app screenshots and the notification demo against an isolated, disposable backend. */
async function main() {
  process.chdir(ROOT);
  configureEnvironment();
  await rm(REPORT_DIR, { recursive: true, force: true });
  await rm(DATA_DIR, { recursive: true, force: true });
  await mkdir(REPORT_DIR, { recursive: true });
  await mkdir(DATA_DIR, { recursive: true });

  execFileSync("pnpm", ["--filter", "@tangow/db", "exec", "prisma", "migrate", "deploy"], {
    cwd: path.join(ROOT, "packages", "db"),
    env: process.env,
    stdio: "inherit",
  });
  const thirdParties = new ThirdPartyConnectorEmulator();
  const { createApp } = await import("../../../../apps/api/src/app.ts");
  const handles = await createApp({
    databaseUrl: process.env.DATABASE_URL!,
    dataDir: DATA_DIR,
    apiHost: "0.0.0.0",
    apiUrl: HOST_API_URL,
    composio: new ComposioEmulator(),
    email: new EmailEmulator(),
    remoteConnectors: {
      fetch: thirdParties.fetch,
      resolveHostname: thirdParties.resolveHostname,
    },
  });

  const fixture = await seedFixture(handles.app, handles.prisma);
  const server = serve({
    fetch: handles.app.fetch,
    hostname: "0.0.0.0",
    port: API_PORT,
  });
  const deviceControl = startDeviceControlServer(server);
  disableIosPasswordSaving();

  try {
    await waitForHealth(`${HOST_API_URL}/health`, 15_000);
    for (const flow of ["screenshots", "widget-ideas", "notification-demo"]) {
      // The final custom widget is gone and the default has expired.
      if (flow === "widget-ideas") {
        await handles.prisma.homeWidget.delete({ where: { id: fixture.spendingId } });
        await handles.prisma.homeWidgetVersion.updateMany({
          where: { widgetId: fixture.trainId },
          data: { expiresAt: new Date() },
        });
      }
      await runProcess(
        "maestro",
        [
          "test",
          "--no-ansi",
          "--flatten-debug-output",
          "--debug-output",
          path.join(REPORT_DIR, "debug", flow),
          "--test-output-dir",
          REPORT_DIR,
          "--format",
          "HTML",
          "--output",
          path.join(REPORT_DIR, `${flow}.html`),
          "-e",
          `APP_ID=${mobile.expo.ios.bundleIdentifier}`,
          "-e",
          `TANGOW_SCREENSHOT_EMAIL=${EMAIL}`,
          "-e",
          `TANGOW_SCREENSHOT_PASSWORD=${PASSWORD}`,
          "-e",
          `TANGOW_SCREENSHOT_BOT_ID=${fixture.botId}`,
          "-e",
          `TANGOW_SCREENSHOT_FAILED_BOT_ID=${fixture.failedBotId}`,
          "-e",
          `TANGOW_SCREENSHOT_FOCUS_BOT_ID=${fixture.focusBotId}`,
          "-e",
          `TANGOW_SCREENSHOT_GROUP_ID=${fixture.groupId}`,
          "-e",
          `TANGOW_SCREENSHOT_MEMBER_GROUP_ID=${fixture.memberGroupId}`,
          "-e",
          `TANGOW_SCREENSHOT_ROUTINE_ID=${fixture.routineId}`,
          "-e",
          `TANGOW_SCREENSHOT_SHARED_BOT_ID=${fixture.sharedBotId}`,
          "-e",
          `TANGOW_SCREENSHOT_SHARE_BOT_ID=${fixture.shareBotId}`,
          "-e",
          `TANGOW_SCREENSHOT_SPACE_ID=${fixture.spaceId}`,
          "-e",
          `TANGOW_SCREENSHOT_VOICE_BOT_ID=${fixture.voiceBotId}`,
          "-e",
          `TANGOW_NOTIFICATION_VIDEO=${path.join(REPORT_DIR, "notification-demo")}`,
          "-e",
          `TANGOW_EXPAND_NOTIFICATIONS_URL=${EXPAND_NOTIFICATIONS_URL}`,
          "-e",
          `TANGOW_API_CONTROL_URL=${API_URL_CONTROL}`,
          path.join(FLOW_DIR, `${flow}.yaml`),
        ],
        process.env,
      );
    }
    await writeFile(
      path.join(REPORT_DIR, "summary.json"),
      `${JSON.stringify({ ok: true }, null, 2)}\n`,
    );
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await new Promise<void>((resolve, reject) => {
      deviceControl.close((error) => (error ? reject(error) : resolve()));
    }).catch(() => undefined);
    await handles.stop().catch(() => undefined);
    await rm(DATA_DIR, { recursive: true, force: true });
  }
}

/**
 * iOS offers to save the fixture password after sign-in, in an alert Maestro often cannot see,
 * so its "Not Now" tap went through to the inbox. Without a booted simulator this is an Android run.
 */
function disableIosPasswordSaving() {
  if (process.platform !== "darwin") return;
  const setting = ["com.apple.WebUI", "AutoFillPasswords", "-bool", "NO"];
  try {
    execFileSync("xcrun", ["simctl", "spawn", "booted", "defaults", "write", ...setting], {
      stdio: "ignore",
    });
  } catch {}
}

/**
 * Maestro host-side helpers: expand the Android shade without flaky status-bar swipes, and take
 * the API down (`/api/down`) and back (`/api/up`) to show an app that cannot reach its server.
 */
function startDeviceControlServer(api: Pick<Server, "listen" | "close" | "closeAllConnections">) {
  const server = createServer((req, res) => {
    if (req.method === "GET" && (req.url === "/api/down" || req.url === "/api/up")) {
      const done = () => res.end("ok");
      if (req.url === "/api/up") api.listen(API_PORT, "0.0.0.0", done);
      else {
        api.close(done);
        api.closeAllConnections();
      }
      return;
    }
    if (req.method !== "GET" || req.url !== "/expand-notifications") {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
    execFile(
      "adb",
      ["shell", "cmd", "statusbar", "expand-notifications"],
      { timeout: 5_000 },
      (error) => {
        res.writeHead(error ? 500 : 200, { "content-type": "text/plain; charset=utf-8" });
        res.end(error ? "Could not expand notifications" : "ok");
      },
    );
  });
  server.listen(DEVICE_CONTROL_PORT, "127.0.0.1");
  return server;
}

function configureEnvironment() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for the isolated mobile screenshot fixture");
  }
  Object.assign(process.env, {
    NODE_ENV: "test",
    WAKEUP_DRIVER: "memory",
    SANDBOX_PROVIDER: "fake",
    AGENT_RUNTIME: "scripted",
    COMPOSIO_API_KEY: "",
    BETTER_AUTH_SECRET: "mobile-screenshot-auth-secret-32chars",
    ENCRYPTION_KEY: "mobile-screenshot-encryption-key-32chars",
    SCREEN_PROXY_SECRET: "mobile-screenshot-screen-secret-32chars",
    BETTER_AUTH_URL: WEB_ORIGIN,
    WEB_ORIGIN,
    API_HOST: "0.0.0.0",
    API_PORT: String(API_PORT),
    API_URL: HOST_API_URL,
    DATA_DIR,
    SIGNUPS_ENABLED: "true",
    SIGNUP_ALLOWLIST: "",
    CI: "1",
  });
}

/** Stands in for the ChatGPT device-code sign-in, then persists through the real completion path. */
async function signInToChatGpt(app: App, cookie: string) {
  const finish = PiOAuthLogins.prototype.finish;
  PiOAuthLogins.prototype.finish = async (_loginId, _actor, persist) => ({
    status: "connected",
    value: await persist({
      status: "connected",
      provider: "openai-codex",
      credential: {
        type: "oauth",
        access: "fake-chatgpt",
        refresh: "fake-refresh",
        expires: Date.now() + 3_600_000,
      } as never,
      signal: new AbortController().signal,
    }),
  });
  try {
    await rpc(app, cookie, "models/finishOAuth", { loginId: "fixture-login" });
  } finally {
    PiOAuthLogins.prototype.finish = finish;
  }
}

async function seedExternalAgents(prisma: PrismaClient, userId: string, referenceId: string) {
  const now = Date.now();
  const day = 86_400_000;
  const createdAt = new Date(now - 20 * day);
  for (const [name, scopes, lastUsedAt] of [
    ["Claude Code", ["tangow:memory", "tangow:chat", "tangow:configure"], new Date(now)],
    ["Codex", ["tangow:configure"], new Date(now - 3 * day)],
    ["Claude", ["tangow:memory"], null],
  ] as const) {
    const grant = {
      userId,
      referenceId,
      scopes: [...scopes],
      resources: [`${WEB_ORIGIN}/mcp`],
      createdAt,
    };
    await prisma.oauthClient.create({
      data: {
        id: randomUUID(),
        clientId: randomUUID(),
        name,
        oauthconsents: { create: { ...grant, id: randomUUID(), updatedAt: createdAt, lastUsedAt } },
        oauthaccesstokens: {
          create: {
            ...grant,
            id: randomUUID(),
            token: randomUUID(),
            expiresAt: new Date(now + day),
          },
        },
      },
    });
  }
}

async function seedFixture(app: App, prisma: PrismaClient) {
  const cookie = await signup(app);
  // A connected model, so the models screen can switch from Auto to a fixed model.
  await rpc(app, cookie, "models/connect", {
    provider: "scripted",
    apiKey: "fake-scripted-key",
    modelId: "scripted",
    label: "Scripted",
  });
  await rpc(app, cookie, "models/connect", {
    provider: "anthropic",
    apiKey: "sk-ant-test-screenshots",
  });
  await signInToChatGpt(app, cookie);
  const researcher = await rpc<{ id: string }>(app, cookie, "bots/create", {
    name: "Researcher",
    title: "Product research",
    description: "Finds evidence and keeps fixture notes organized.",
    instructions: "Find evidence and summarize it clearly.",
    notifyOnFinish: true,
  });
  // Up already: on iOS, booting it from a link opened over the avatar sheet leaves its screen blank.
  await rpc(app, cookie, "computer/boot", { botId: researcher.id });
  await prisma.volumeSkill.create({
    data: {
      botId: researcher.id,
      source: "shared",
      name: "team-review",
      description: "Review shared work before publishing.",
      path: "/workspace/shared/skills/team-review/SKILL.md",
      content: "",
      contentHash: "0".repeat(64),
    },
  });
  const writer = await rpc<{ id: string }>(app, cookie, "bots/create", {
    name: "Writer",
    title: "Clear writing",
    description: "Turns research into concise drafts.",
    instructions: "Write concise drafts from the available evidence.",
    notifyOnFinish: true,
  });
  const support = await rpc<{ id: string }>(app, cookie, "bots/create", {
    name: "Support",
    title: "Customer support",
    description: "Prepares friendly customer replies.",
    instructions: "Prepare accurate and friendly customer replies.",
    notifyOnFinish: false,
  });
  const archived = await rpc<{ id: string }>(app, cookie, "bots/create", {
    name: "Archived fixture",
    title: "Archived",
    description: "A recoverable archived bot for account screenshots.",
    instructions: "Remain archived.",
    notifyOnFinish: true,
  });
  await rpc(app, cookie, "bots/archive", { botId: archived.id });
  // A bot just created: its thread opens on the focus question, as after New bot.
  const planner = await rpc<{ id: string }>(app, cookie, "bots/create", {
    name: "Planner",
    title: "Weekly planning",
    description: "Keeps the week on track.",
    instructions: "Plan the week from the connected apps.",
    notifyOnFinish: true,
  });
  await rpc(app, cookie, "onboarding/promptFocus", { botId: planner.id });

  const guide = await rpc<{ id: string }>(app, cookie, "bots/create", {
    name: "Guide",
    title: "Trips",
    description: "Plans trips.",
    instructions: "Plan the trips.",
    notifyOnFinish: true,
  });
  await seedVoiceReplies(prisma, guide.id);

  const group = await rpc<{ id: string }>(app, cookie, "groups/create", {
    name: "Launch team",
    // Researcher is the primary bot: it stays out of a group the teammate joins.
    botIds: [writer.id, support.id],
  });
  await rpc(app, cookie, "memory/save", { groupId: group.id, text: "Launch on Thursday." });
  // An archived group, so Settings shows its Archived groups section.
  const archivedGroup = await rpc<{ id: string }>(app, cookie, "groups/create", {
    name: "Spring offsite",
    botIds: [researcher.id, support.id],
  });
  await rpc(app, cookie, "groups/archive", { groupId: archivedGroup.id });
  const routine = await rpc<{ id: string }>(app, cookie, "routines/create", {
    botId: researcher.id,
    name: "Weekly fixture review",
    prompt: "Review the fixture launch notes and summarize the open questions.",
    crons: ["0 9 * * 1"],
    timezone: "UTC",
    active: true,
    notify: true,
  });

  const botThread = await prisma.thread.findUniqueOrThrow({ where: { botId: researcher.id } });
  const groupThread = await prisma.thread.findUniqueOrThrow({ where: { groupId: group.id } });
  await seedExchange(prisma, botThread, {
    botId: researcher.id,
    question: "Summarize the fixture launch checklist.",
    ask: { text: "Which checklist should I use?", answer: "The launch checklist." },
    reply: "The fixture workspace is ready.",
  });
  const { id: runId } = await prisma.run.findFirstOrThrow({ where: { threadId: botThread.id } });
  const spend = {
    spaceId: botThread.spaceId,
    userId: botThread.userId,
    botId: researcher.id,
    provider: "scripted",
    model: "scripted",
  };
  await prisma.usageRecord.createMany({
    data: [
      { ...spend, runId, category: "everyday", inputTokens: 1500, outputTokens: 180 },
      { ...spend, runId, category: "recall", inputTokens: 340, outputTokens: 32 },
      { ...spend, category: "night", inputTokens: 920, outputTokens: 86 },
    ],
  });
  await seedRoutineResult(prisma, botThread, researcher.id, routine.id);
  const parent = await prisma.run.findFirstOrThrow({
    where: { threadId: botThread.id, trigger: "user" },
  });
  const owner = {
    spaceId: parent.spaceId,
    userId: parent.userId,
    botId: researcher.id,
    threadId: botThread.id,
  };
  const task = await prisma.task.create({
    data: {
      ...owner,
      status: "completed",
      prompt: "Check deadlines",
      helperName: "Check deadlines",
    },
  });
  await prisma.run.create({
    data: {
      ...owner,
      taskId: task.id,
      status: "completed",
      trigger: "helper",
      parentRunId: parent.id,
      completedAt: new Date(),
    },
  });
  const supportThread = await prisma.thread.findUniqueOrThrow({ where: { botId: support.id } });
  await seedFailedRun(prisma, supportThread, support.id);
  const sharing = await seedSharedBots(app, cookie, prisma, writer.id);
  const { teammate, teammateId, ...shared } = sharing;
  // The teammate joins the group and asks Writer, shared with her, before the user's own exchange.
  await rpc(app, cookie, "groups/update", { groupId: group.id, userIds: [teammateId] });
  await seedExchange(prisma, groupThread, {
    botId: writer.id,
    authorId: teammateId,
    question: "I'll take the press quote.",
    reply: "Here's a tighter quote for the release.",
  });
  await seedExchange(prisma, groupThread, {
    botId: writer.id,
    question: "Coordinate the fixture launch plan.",
    reply: "The fixture launch plan is ready.",
    widget: {
      name: "launch-checklist.html",
      title: "Launch checklist",
      html: `<div class="stack"><h1>Launch checklist</h1><div class="grid"><div class="card stat"><div class="value">3</div><div class="label">Ready to launch</div></div><div class="card"><span class="badge">On track</span><p>Research, writing and support are ready.</p></div></div><table data-kit="chart sort"><thead><tr><th>Track</th><th>Done</th></tr></thead><tbody><tr><th>Research</th><td>8</td></tr><tr><th>Writing</th><td>5</td></tr><tr><th>Support</th><td>3</td></tr></tbody></table><button class="button" onclick="this.textContent='Reviewed'">Review checklist</button></div>`,
    },
  });
  await seedImageStacks(app, cookie, prisma, botThread, researcher.id);
  await prisma.$transaction((tx) =>
    appendSessionEntryInTransaction(tx, {
      sessionId: botThread.sessionId as SessionId,
      feedBotId: researcher.id,
      type: "user.message",
      payload: {
        source: "channel",
        agent: { name: "Claude Code" },
        blocks: [
          {
            kind: "text",
            text: "Compare the notes from our last two project reviews with the launch checklist. Pull out the decisions we still need to make, starting with the ones that could change the release date. For each one, include the options we discussed and who can make the final call.",
          },
        ],
      },
    }),
  );
  const spending = await prisma.homeWidget.create({
    data: {
      userId: botThread.userId,
      spaceId: botThread.spaceId,
      botId: researcher.id,
      title: "Spending",
      lastShownAt: new Date(),
    },
  });
  for (const budget of [false, true]) {
    await seedExchange(prisma, botThread, {
      botId: researcher.id,
      question: budget ? "Add my remaining budget." : "Make a widget for my spending.",
      reply: budget ? "Your budget is $1,800 this month." : "I'll update it each morning.",
      widget: {
        name: "spending.html",
        title: "Spending",
        homeWidgetId: spending.id,
        frame: spendingWidget(budget),
      },
    });
  }
  await seedExchange(prisma, botThread, {
    botId: researcher.id,
    question: "Delete the plants widget.",
    reply: "Done. I'll keep reminding you to water them here.",
    deletedWidget: "Plants",
  });
  const train = await prisma.homeWidget.create({
    data: { userId: botThread.userId, defaultOf: botThread.userId },
  });
  await seedExchange(prisma, botThread, {
    botId: researcher.id,
    question: "When is my train?",
    reply: "08:04, track 12. I can keep that on your Home Screen.",
    widget: {
      name: "next-train.html",
      title: "Next train",
      homeWidgetId: train.id,
      frame: trainWidget(),
    },
  });
  const { scoutId } = await seedChannelCards(app, cookie, prisma, {
    primary: researcher.id,
    lead: writer.id,
  });
  await seedWaitingCards(prisma, scoutId);
  // A group the teammate created with the user: its settings are hers to change.
  const { userId } = await rpc<{ userId: string }>(app, cookie, "me");
  const memberGroup = await rpc<{ id: string }>(
    app,
    teammate,
    "groups/create",
    { name: "Release crew", botIds: [shared.sharedBotId], userIds: [userId] },
    sharing.spaceId,
  );

  return {
    botId: researcher.id,
    spendingId: spending.id,
    trainId: train.id,
    failedBotId: support.id,
    focusBotId: planner.id,
    voiceBotId: guide.id,
    groupId: group.id,
    memberGroupId: memberGroup.id,
    routineId: routine.id,
    ...shared,
  };
}

/**
 * A channel the primary bot proposed and the user created in a second space, then one created in
 * the first space, each brief the primary's first message there, then a proposal still waiting.
 * Shown in Writer's thread, which no other capture uses.
 */
async function seedChannelCards(
  app: App,
  cookie: string,
  prisma: PrismaClient,
  { primary, lead }: { primary: string; lead: string },
) {
  const bots = [
    { id: lead, name: "Writer" },
    { id: primary, name: "Researcher" },
  ];
  const card = (
    name: string,
    brief: string,
    section: string | null,
    space: { id: string; name: string | null } = { id: "personal", name: null },
    cardBots = bots,
  ) =>
    channelCardBlock(randomUUID(), {
      name,
      brief,
      space,
      section: section ? { id: "section", name: section } : null,
      bots: cardBots,
      proposalKey: proposalKey(name),
    });
  const postBrief = async (groupId: string, text: string) => {
    const channelThread = await prisma.thread.findUniqueOrThrow({ where: { groupId } });
    await prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, {
        threadId: channelThread.id,
        botId: primary,
        blocks: [{ kind: "text", text }],
      }),
    );
  };
  const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: lead } });

  // Scout lives in Studio; Researcher, the primary bot, is not a member there.
  const studio = await rpc<{ id: string }>(app, cookie, "spaces/create", { name: "Studio" });
  await seedExternalAgents(prisma, thread.userId, studio.id);
  const scout = await rpc<{ id: string }>(
    app,
    cookie,
    "bots/create",
    {
      name: "Scout",
      title: "Brand research",
      description: "Gathers references for the studio.",
      instructions: "Gather references and summarize them.",
      notifyOnFinish: true,
    },
    studio.id,
  );
  const studioBrief = "Refresh the studio's brand for the spring launch.\nCollect five references.";
  const studioChannel = await rpc<{ id: string }>(
    app,
    cookie,
    "groups/create",
    { name: "Brand refresh", botIds: [scout.id] },
    studio.id,
  );
  await postBrief(studioChannel.id, studioBrief);
  await seedExchange(prisma, thread, {
    botId: lead,
    question: "The studio needs a brand refresh before the spring launch.",
    reply: "Scout can collect references in Studio.",
    proposal: {
      card: card("Brand refresh", studioBrief, null, { id: studio.id, name: "Studio" }, [
        { id: scout.id, name: "Scout" },
        { id: primary, name: "Researcher" },
      ]),
      groupId: studioChannel.id,
      spaceId: studio.id,
    },
  });

  const brief = "Plan four days in Lisbon in May for two.\nBudget 1,200 euros, flights from Paris.";
  const channel = await rpc<{ id: string }>(app, cookie, "groups/create", {
    name: "Lisbon trip",
    botIds: [lead],
  });
  await postBrief(channel.id, brief);
  await seedExchange(prisma, thread, {
    botId: lead,
    question: "I want to plan four days in Lisbon in May.",
    reply: "Lisbon in May is a good call: warm, before the summer crowds.",
    proposal: { card: card("Lisbon trip", brief, null), groupId: channel.id },
  });
  await seedExchange(prisma, thread, {
    botId: lead,
    question: "We need a freelance designer for the new site, ideally by March.",
    reply: "I'll start with portfolios that fit a small product site.",
    proposal: {
      card: card(
        "Designer search",
        "Find a freelance designer for the new site by March.\nShortlist three portfolios.",
        "Work",
      ),
    },
  });
  return { scoutId: scout.id };
}

/** A question and a mail draft Scout still waits on, so Your turn lists more than a proposal. */
async function seedWaitingCards(prisma: PrismaClient, scoutId: string) {
  const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: scoutId } });
  const sourceMessageId = await seedExchange(prisma, thread, {
    botId: scoutId,
    question: "Find references for the spring launch.",
    reply: "I found twelve references; before I narrow them down:",
    waiting: {
      kind: "ask",
      text: "",
      status: "pending",
      questions: [
        {
          id: "mood",
          question: "Which **mood** should the references follow?",
          options: [
            { id: "calm", label: "Calm and airy", description: "Soft light, open space" },
            { id: "bold", label: "Bold and graphic", description: "Strong colour, big type" },
          ],
        },
      ],
    },
  });
  await prisma.memory.create({
    data: {
      id: "launch01",
      spaceId: thread.spaceId,
      userId: thread.userId,
      text: "The launch is in spring.",
      sourceThreadId: thread.id,
      sourceMessageId,
    },
  });
  await seedExchange(prisma, thread, {
    botId: scoutId,
    question: "Ask the photographer about the shoot date.",
    reply: "Here is the email, ready to send.",
    waiting: {
      kind: "ask",
      approvalEffectId: randomUUID(),
      text: "Send this email?",
      status: "pending",
      actions: [
        { id: "allow", label: "Send" },
        { id: "deny", label: "Discard" },
      ],
      draft: {
        app: { name: "Mail", logo: null, account: "studio@example.com" },
        recipients: [{ role: "to", address: "lena@example.com" }],
        subject: "Spring shoot date",
        body: "Hi Lena,\n\nCould we move the spring shoot to Thursday the 12th? The light is better in the morning.\n\nThanks!",
      },
    },
  });
  await seedExchange(prisma, thread, {
    botId: scoutId,
    question: "Check the poster delivery.",
    reply: "The printer delivers the posters on Friday morning. Where should they go?",
    yourTurn: {
      context: "The printer delivers the posters on Friday morning.",
      question: "Where should they go?",
    },
  });
  await seedExchange(prisma, thread, {
    botId: scoutId,
    question: "Find a date for the visit.",
    reply: "When do you want to visit the museum? Tuesday at 10 or Thursday at 2?",
    yourTurn: {
      question: "When do you want to visit the museum?",
      options: ["Tuesday at 10", "Thursday at 2"],
    },
  });
}

/** A reply cut short because its model has no usage left, the newest outcome of the thread. */
async function seedFailedRun(prisma: PrismaClient, thread: FixtureThread, botId: string) {
  const prompt = "Draft the reply to the refund request.";
  const question = await createThreadMessage(prisma, {
    threadId: thread.id,
    role: "user",
    feedBotId: botId,
    blocks: [{ kind: "text", text: prompt }],
  });
  const owner = { spaceId: thread.spaceId, userId: thread.userId, botId, threadId: thread.id };
  const task = await prisma.task.create({ data: { ...owner, prompt, status: "failed" } });
  const error = "You have hit your ChatGPT usage limit (go plan). Try again in ~43000 min.";
  const run = await prisma.run.create({
    data: {
      ...owner,
      taskId: task.id,
      status: "failed",
      trigger: "user",
      modelProvider: "scripted",
      modelId: "scripted",
      sourceMessageId: question.id,
      error,
      startedAt: new Date(Date.now() - 2_000),
      completedAt: new Date(),
    },
  });
  await prisma.$transaction(async (tx) => {
    await appendSessionEntryInTransaction(tx, {
      type: "run.started",
      sessionId: thread.sessionId as SessionId,
      botId,
      runId: run.id,
      payload: {
        trigger: { kind: "message", entryId: question.id as EntryId },
        model: { provider: "scripted", id: "scripted" },
        effort: null,
      },
    });
    await createBotMessageInTransaction(tx, {
      threadId: thread.id,
      botId,
      runId: run.id,
      blocks: [{ kind: "text", text: "I have the order and the refund policy. Drafting it now." }],
    });
    await appendRunFinishedInTransaction(tx, run.id, { status: "failed", error });
  });
}

/** A completed run of "Weekly fixture review", its final words shown in the bot's thread. */
async function seedRoutineResult(
  prisma: PrismaClient,
  thread: FixtureThread,
  botId: string,
  routineId: string,
) {
  const task = await prisma.task.create({
    data: {
      spaceId: thread.spaceId,
      userId: thread.userId,
      botId,
      threadId: thread.id,
      prompt: "Review the fixture launch notes and summarize the open questions.",
      status: "completed",
    },
  });
  const run = await prisma.run.create({
    data: {
      spaceId: thread.spaceId,
      userId: thread.userId,
      botId,
      threadId: thread.id,
      taskId: task.id,
      routineId,
      status: "completed",
      trigger: "routine",
      modelProvider: "scripted",
      modelId: "scripted",
      startedAt: new Date(Date.now() - 2_000),
      completedAt: new Date(),
    },
  });
  const model = { provider: "scripted", id: "scripted" };
  const started = {
    routineId,
    name: "Weekly fixture review",
    scheduledAt: new Date().toISOString(),
  };
  await prisma.$transaction(async (tx) => {
    const sessionId = await openRoutineSessionInTransaction(
      tx,
      { id: run.id, spaceId: thread.spaceId, threadId: thread.id, botId },
      { ...started, trigger: "routine", model, notify: true },
    );
    await appendSessionEntryInTransaction(tx, {
      type: "run.started",
      sessionId,
      botId,
      runId: run.id,
      payload: { trigger: { kind: "routine", ...started }, model, effort: null },
    });
    const callId = "call-1";
    await appendSessionEntryInTransaction(tx, {
      type: "tool.call",
      sessionId,
      botId,
      runId: run.id,
      payload: { callId, name: "web_search", input: '{"query":"fixture launch"}' },
    });
    await appendSessionEntryInTransaction(tx, {
      type: "tool.result",
      sessionId,
      botId,
      runId: run.id,
      payload: { callId, output: "Fixture launch notes", isError: false, artifactIds: [] },
    });
    await appendRunFinishedInTransaction(
      tx,
      run.id,
      { status: "completed" },
      {
        usage: { inputTokens: 1520, outputTokens: 96 },
        result: "Two open questions remain on the fixture launch.",
      },
    );
  });
}

/**
 * A teammate joins the Space and shares "Release notes" with everyone in it: the screenshot user
 * then has their own thread with it, where a run saved for the team and a declared MCP server
 * asks to be added. The screenshot user shares Writer with the teammate in turn, with a skill and
 * an app, and Writer keeps a team memory.
 */
async function seedSharedBots(app: App, cookie: string, prisma: PrismaClient, writerId: string) {
  const { spaceId, userId } = await rpc<{ spaceId: string; userId: string }>(app, cookie, "me");
  const teammateEmail = "mobile-screenshots-teammate@example.test";
  const { invitations } = await rpc<{ invitations: Array<{ id: string }> }>(
    app,
    cookie,
    "spaces/createInvite",
    { spaceId, emails: [teammateEmail] },
  );
  const teammate = await signup(app, teammateEmail, "Grace Hopper");
  await rpc(app, teammate, "spaces/acceptInvite", { token: invitations[0]!.id });
  const releaseNotes = await rpc<{ id: string }>(
    app,
    teammate,
    "bots/create",
    {
      name: "Release notes",
      title: "Weekly release notes",
      description: "Drafts the release notes from merged work.",
      instructions: "Draft clear release notes.",
      notifyOnFinish: true,
    },
    spaceId,
  );
  await rpc(
    app,
    teammate,
    "bots/share",
    { botId: releaseNotes.id, visibility: "space", userIds: [] },
    spaceId,
  );
  // Its dedicated computer is up, as when the screenshot user's run uses it.
  await rpc(app, teammate, "computer/boot", { botId: releaseNotes.id }, spaceId);
  // Listing the roster gives the screenshot user their own thread with the shared bot.
  await rpc(app, cookie, "bots/list");
  const memberThread = await prisma.thread.findFirstOrThrow({
    where: { memberBotId: releaseNotes.id, userId },
  });
  await seedExchange(prisma, memberThread, {
    botId: releaseNotes.id,
    question: "When do release notes go out?",
    cards: [
      {
        kind: "app_connect",
        connectorId: "mcp",
        provider: "mcp-linear",
        name: "Linear",
        description: "Issues and projects for the release.",
        logo: null,
        status: "pending",
      },
    ],
    reply: "On Thursdays. I'll remember that for the team.",
    teamFacts: ["Release notes go out on Thursdays"],
  });

  const { userId: teammateId } = await rpc<{ userId: string }>(app, teammate, "me");
  const skill = await rpc<{ id: string }>(app, cookie, "agentSkills/create", {
    name: "changelog",
    description: "Write the changelog from merged work.",
    body: "Steps",
  });
  const gmail = await rpc<{ connectionId: string }>(app, cookie, "connections/begin", {
    connectorId: "composio",
    provider: "GMAIL",
    displayName: "Gmail",
  });
  await rpc(app, cookie, "connections/complete", { connectionId: gmail.connectionId });
  await rpc(app, cookie, "bots/share", {
    botId: writerId,
    visibility: "people",
    userIds: [teammateId],
    connectors: [{ kind: "app", connectorId: "composio", provider: "GMAIL" }],
  });
  await rpc(app, cookie, "agentSkills/setAccess", {
    skillId: skill.id,
    bots: [{ botId: writerId, enabled: true }],
  });
  const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: writerId } });
  const endedAt = new Date();
  await prisma.user.update({
    where: { id: userId },
    data: {
      dreamOn: true,
      nightStartedAt: new Date(+endedAt - 60000),
      nightEndedAt: endedAt,
      nightFailed: true,
      nightFailedBotIds: [writerId],
    },
  });
  const [calendar, slack] = await Promise.all(
    ["Work", "Slack", "Linear", "Notion"].map((displayName) =>
      prisma.connection.create({
        data: {
          userId,
          spaceId,
          displayName,
          provider: displayName === "Work" ? "GOOGLECALENDAR" : displayName.toUpperCase(),
          status: "connected",
        },
      }),
    ),
  );
  await prisma.observation.createMany({
    data: [
      {
        id: "fridays",
        userId,
        text: "Friday afternoon meetings are usually moved.",
        firstSeenAt: new Date("2026-12-03T12:00Z"),
        seenIn: [calendar!.id],
      },
      {
        id: "printing",
        userId,
        text: "The print deadline has slipped three times, and the newsletter depends on it.",
        firstSeenAt: new Date("2026-12-08T12:00Z"),
        lastSeenAt: new Date("2026-12-09T12:00Z"),
        seenIn: [calendar!.id, slack!.id],
      },
    ],
  });
  await prisma.memory.createMany({
    data: [
      {
        id: "brochure",
        userId,
        spaceId,
        botId: writerId,
        endedAt,
        text: "The spring catalogue is due on 12 March.",
      },
      {
        id: "pass",
        userId,
        spaceId,
        botId: writerId,
        endedAt,
        text: "The press pass expires on 30 November.",
      },
      { id: "personal", userId, text: "I prefer short replies.", sourceThreadId: thread.id },
      { id: "metric01", userId, text: "I use metric units." },
      { id: "summary1", userId, text: "I read summaries first." },
      { id: "tables01", userId, text: "I like tables." },
      {
        id: "calendar",
        userId,
        spaceId,
        text: "Planning starts on Mondays.",
        seenIn: [calendar!.id],
      },
      { id: "shopping", userId, spaceId, text: "Groceries arrive on Fridays." },
      {
        id: "briefing",
        userId,
        spaceId,
        botId: writerId,
        text: "Start drafts with a one-line summary.",
        sourceThreadId: thread.id,
      },
      { id: "releases", spaceId, botId: writerId, text: "Release notes go out on Thursdays." },
    ],
  });
  await prisma.memoryDocument.create({
    data: {
      spaceId,
      userId,
      botId: writerId,
      scope: "team",
      path: "MEMORY.md",
      content: "- Drafts go to the launch channel before noon.",
    },
  });
  return { sharedBotId: releaseNotes.id, shareBotId: writerId, teammate, teammateId, spaceId };
}

type FixtureThread = {
  id: string;
  spaceId: string;
  userId: string;
  sessionId: string;
  groupId: string | null;
};

function spendingWidget(budget: boolean) {
  const now = new Date();
  const drawn = normalizeHomeWidget(
    {
      summary: budget ? "$560 remaining" : "$1,240 spent",
      expires_at: new Date(now.getTime() + 3_600_000).toISOString(),
      layout: {
        background: "card",
        tree: {
          type: "vstack",
          align: "leading",
          width: "fill",
          height: "fill",
          children: [
            { type: "text", value: "December", color: "muted", size: 14 },
            { type: "spacer" },
            {
              type: "hstack",
              width: "fill",
              children: [
                { type: "text", value: "$1,240", size: 34, weight: "bold" },
                { type: "spacer" },
                {
                  type: "text",
                  value: budget ? "$560 left" : "Spent so far",
                  size: 16,
                  weight: "semibold",
                },
              ],
            },
            ...(budget
              ? [{ type: "progress", value: 1240 / 1800, height: 10, width: "fill" }]
              : []),
            { type: "spacer" },
            { type: "text", value: "Groceries $420   Travel $260   Other $560", size: 13 },
          ],
        },
      },
    },
    now,
  );
  if ("errors" in drawn) throw new Error(drawn.errors.join());
  return drawn.frames[0]!;
}

function trainWidget() {
  const text = (value: string, size: number, color: string, weight = "regular") => ({
    type: "text",
    value,
    size,
    color,
    weight,
  });
  const row = (...children: object[]) => ({
    type: "hstack",
    width: "fill",
    children: [children[0], { type: "spacer" }, children[1]],
  });
  const now = new Date();
  const drawn = normalizeHomeWidget(
    {
      summary: "Train at 08:04, track 12",
      expires_at: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      layout: {
        background: "#0E1A2A",
        tree: {
          type: "vstack",
          align: "leading",
          width: "fill",
          height: "fill",
          children: [
            row(text("Central Station", 16, "#FFFFFF", "semibold"), {
              ...text("Track 12", 13, "#0E1A2A", "semibold"),
              padding: { top: 3, bottom: 3, leading: 8, trailing: 8 },
              background: "#FFCB45",
              radius: 6,
            }),
            { type: "spacer" },
            text("08:04", 50, "#FFCB45", "semibold"),
            { type: "spacer" },
            row(text("Car 7, seat 42", 14, "#C5CDD7"), text("Arrival 10:02", 14, "#C5CDD7")),
          ],
        },
      },
    },
    now,
  );
  if ("errors" in drawn) throw new Error(drawn.errors.join());
  return drawn.frames[0]!;
}

async function seedExchange(
  prisma: PrismaClient,
  thread: FixtureThread,
  exchange: {
    botId: string;
    /** Another person of a group who asks, the run then answering them. */
    authorId?: string;
    question: string;
    ask?: { text: string; answer: string };
    reply: string;
    yourTurn?: ReplyQuestion;
    widget?: { name: string; title: string } & (
      | { html: string }
      | { homeWidgetId: string; frame: HomeWidgetFrame }
    );
    deletedWidget?: string;
    /** Cards the thread shows before the reply, such as an app the bot needs. */
    cards?: MessageBlock[];
    /** Saved for the team after the reply, as a shared bot's `remember` does. */
    teamFacts?: string[];
    /** A card the run still waits on after the reply: a question, or an approval such as a draft. */
    waiting?: Extract<MessageBlock, { kind: "ask" }>;
    /** A proposal card after the reply: created as `groupId` when given, else still waiting. */
    proposal?: {
      card: Extract<MessageBlock, { kind: "ask" }>;
      groupId?: string;
      /** The created channel's space, when it is not the thread's. */
      spaceId?: string;
    };
  },
) {
  const question = await createThreadMessage(prisma, {
    threadId: thread.id,
    role: "user",
    feedBotId: exchange.botId,
    blocks: [{ kind: "text", text: exchange.question }],
    authorId: exchange.authorId,
  });
  const userId = exchange.authorId ?? thread.userId;
  const task = await prisma.task.create({
    data: {
      spaceId: thread.spaceId,
      userId,
      botId: exchange.botId,
      threadId: thread.id,
      prompt: exchange.question,
      status: "completed",
    },
  });
  const run = await prisma.run.create({
    data: {
      spaceId: thread.spaceId,
      userId,
      botId: exchange.botId,
      threadId: thread.id,
      taskId: task.id,
      status: "completed",
      trigger: "user",
      modelProvider: "scripted",
      modelId: "scripted",
      sourceMessageId: question.id,
      startedAt: new Date(Date.now() - 2_000),
      completedAt: new Date(),
    },
  });
  const append = (entry: Pick<SessionEntry, "type" | "payload">) =>
    prisma.$transaction((tx) =>
      appendSessionEntryInTransaction(tx, {
        ...entry,
        sessionId: thread.sessionId as SessionId,
        botId: exchange.botId,
        runId: run.id,
      } as SessionEntryDraft),
    );
  await append({
    type: "run.started",
    payload: {
      trigger: { kind: "message", entryId: question.id as EntryId },
      model: { provider: "scripted", id: "scripted" },
      effort: null,
    },
  });
  const publish = (blocks: MessageBlock[], toPerson?: true, yourTurn?: ReplyQuestion) =>
    prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, {
        threadId: thread.id,
        botId: exchange.botId,
        runId: run.id,
        toPerson,
        yourTurn,
        blocks,
      }),
    );
  if (exchange.ask) {
    const askId = await publish([{ kind: "ask", text: exchange.ask.text }]);
    await createThreadMessage(prisma, {
      threadId: thread.id,
      role: "user",
      feedBotId: exchange.botId,
      blocks: [{ kind: "text", text: exchange.ask.answer }],
      replyToMessageId: askId,
      replyQuote: exchange.ask.text,
    });
  }
  let homePreview: MessageBlock | undefined;
  if (exchange.widget) {
    const { name, title } = exchange.widget;
    const html =
      "frame" in exchange.widget ? homeWidgetHtml(exchange.widget.frame) : exchange.widget.html;
    const bytes = new TextEncoder().encode(html);
    const store = new LocalArtifactStore(DATA_DIR);
    const stored = await store.put(
      { name, mimeType: "text/html", bytes },
      {
        operationId: run.id,
        traceId: run.id,
        spaceId: thread.spaceId,
        userId: thread.userId,
        botId: exchange.botId,
        signal: new AbortController().signal,
      },
    );
    const artifact = await prisma.artifact.create({
      data: {
        spaceId: thread.spaceId,
        userId: thread.userId,
        botId: exchange.botId,
        groupId: thread.groupId,
        // The version owns the run. A home drawing is not also a file on the regular shelves.
        runId: "frame" in exchange.widget ? null : run.id,
        name,
        mimeType: "text/html",
        size: bytes.byteLength,
        hash: stored.hash,
        storageKey: stored.id,
        isWidget: true,
      },
    });
    const block: MessageBlock = { kind: "widget", title, artifactId: artifact.id };
    if ("frame" in exchange.widget) {
      const { homeWidgetId, frame } = exchange.widget;
      const version = await prisma.homeWidgetVersion.create({
        data: {
          widgetId: homeWidgetId,
          runId: run.id,
          threadId: thread.id,
          input: {},
          frames: [frame],
          format: HOME_WIDGET_FORMAT,
          setAt: new Date(),
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      homePreview = { ...block, homeWidgetId, homeWidgetVersionId: String(version.id) };
    } else await publish([block]);
  }
  for (const card of exchange.cards ?? []) await publish([card]);
  await publish(
    [{ kind: "text", text: exchange.reply }],
    exchange.yourTurn ? true : undefined,
    exchange.yourTurn,
  );
  if (homePreview) await publish([homePreview], true);
  if (exchange.teamFacts) {
    await append({ type: "memory.revised", payload: { facts: exchange.teamFacts, team: true } });
  }
  if (exchange.waiting) {
    const card = exchange.waiting;
    if (card.approvalEffectId) {
      await append({
        type: "effect.requested",
        payload: { effectId: card.approvalEffectId, effectKind: "draft", proposal: {}, card },
      });
    } else await publish([card]);
    await prisma.run.update({
      where: { id: run.id },
      data: { status: "waiting_input", completedAt: null },
    });
    return question.id;
  }
  if (exchange.proposal) {
    const { card, groupId, spaceId } = exchange.proposal;
    const effectId = card.approvalEffectId!;
    const requested = await append({
      type: "effect.requested",
      payload: { effectId, effectKind: "channel_proposal", proposal: {}, card },
    });
    if (!groupId) {
      await prisma.run.update({
        where: { id: run.id },
        data: { status: "waiting_input", completedAt: null },
      });
      return question.id;
    }
    await append({
      type: "effect.resolved",
      payload: { effectId, decision: "approved", answerId: "allow" },
    });
    await append({
      type: "effect.applied",
      payload: { target: requested.id, groupId, ...(spaceId ? { spaceId } : {}) },
    });
  }
  await append({
    type: "run.finished",
    payload: { status: "completed", usage: { inputTokens: 1840, outputTokens: 212 } },
  });
  if (exchange.deletedWidget) {
    await append({ type: "home_widget.deleted", payload: { title: exchange.deletedWidget } });
  }
  return question.id;
}

async function seedVoiceReplies(prisma: PrismaClient, botId: string) {
  const { id: threadId } = await prisma.thread.findUniqueOrThrow({ where: { botId } });
  for (const { heard, reply, voice } of [
    {
      heard: "Draft a two-day plan for Lisbon.",
      reply: "Done. Day one covers Alfama and Graça, day two Belém.",
    },
    {
      heard: "What is the weather like there in October?",
      reply: "Mild, around twenty degrees, with a few showers.",
      voice: true as const,
    },
    {
      heard: "And what is a pastel de nata?",
      reply:
        "It is a small custard tart with a crisp, flaky crust and a scorched top. People eat them warm, often with cinnamon, and usually standing at the counter with a coffee.",
      voice: true as const,
    },
  ]) {
    const text = (words: string): MessageBlock[] => [{ kind: "text", text: words }];
    await createThreadMessage(prisma, { threadId, role: "user", voice, blocks: text(heard) });
    await prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, { threadId, botId, voice, blocks: text(reply) }),
    );
  }
}

/** Screenshots and a road trip's photos as the stacks the mobile thread draws, a few seconds apart. */
async function seedImageStacks(
  app: App,
  cookie: string,
  prisma: PrismaClient,
  thread: FixtureThread,
  botId: string,
) {
  const start = Date.now() - 40 * 60_000;
  await prisma.sessionEntry.updateMany({
    where: { sessionId: thread.sessionId },
    data: { createdAt: new Date(start - 60_000) },
  });
  const stamp = (id: string, seconds: number) =>
    prisma.sessionEntry.update({
      where: { id },
      data: { createdAt: new Date(start + seconds * 1000) },
    });
  const user = async (seconds: number, blocks: MessageBlock[]) => {
    const entry = await createThreadMessage(prisma, {
      threadId: thread.id,
      role: "user",
      feedBotId: botId,
      blocks,
    });
    await stamp(entry.id, seconds);
  };
  const bot = async (seconds: number, blocks: MessageBlock[]) => {
    const id = await prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, { threadId: thread.id, botId, blocks }),
    );
    await stamp(id!, seconds);
  };
  const upload = async (name: string, bytes: Buffer) =>
    messageBlockForArtifact(
      await rpc<{ id: string; name: string; mimeType: string; size: number }>(
        app,
        cookie,
        "artifacts/create",
        { botId, name, mimeType: "image/png", contentBase64: bytes.toString("base64") },
      ),
    );
  const screenshots = await Promise.all(
    [0, 1, 2, 3].map((n) => upload(`screenshot-${n + 1}.png`, fakeScreenshot(n))),
  );
  const photos = await Promise.all(
    Array.from({ length: 15 }, (_, n) => upload(`photo-${n + 1}.png`, fakePhoto(n))),
  );

  await user(0, [{ kind: "text", text: "Find me a good deal on an official MagSafe charger" }]);
  await bot(5, [{ kind: "text", text: "Comparing prices at Apple and two retailers." }]);
  for (const [n, block] of screenshots.slice(0, 3).entries()) await bot(15 + n * 7, [block]);
  await bot(40, [{ kind: "text", text: "The cheapest is €26.81, instead of €49." }]);

  await user(900, [
    { kind: "text", text: "Our road trip, pick the 10 best" },
    ...photos.slice(0, 4),
  ]);
  await user(908, photos.slice(4, 8));
  await user(915, photos.slice(8, 12));
  await user(922, photos.slice(12));

  await bot(1800, [screenshots[3]!]);
}

/** A 1280x900 web page: grey bars and blocks on a neutral background, no brand. */
function fakeScreenshot(n: number) {
  const blocks = [
    [0, 0, 1280, 72, 226],
    [96, 140, 560, 520, 214],
    [680, 140, 1184, 190, 200],
    [680, 220, 1000, 262, 232],
    [680, 330, 1184, 600, 238 - n * 6],
    [96, 700, 1184, 760, 220],
  ];
  return png(1280, 900, (x, y) => {
    const grey = blocks.find(([x0, y0, x1, y1]) => x >= x0! && x < x1! && y >= y0! && y < y1!);
    const v = grey ? grey[4]! : 246;
    return [v, v, v + 2];
  });
}

/** A 1600x1200 landscape (a couple of portraits): a hue-shifted gradient with a simple sun. */
function fakePhoto(n: number) {
  const [width, height] = n === 3 || n === 9 ? [1200, 1600] : [1600, 1200];
  const hue = (n * 47) % 360;
  const channel = (offset: number, level: number) => {
    const k = (offset + hue / 60) % 6;
    return Math.round(255 * level * (1 - Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return png(width, height, (x, y) => {
    const t = y / height;
    const sun = (x - width * 0.7) ** 2 + (y - height * 0.3) ** 2 < (width * 0.1) ** 2;
    if (sun) return [255, 244, 214];
    const level = 1 - 0.55 * t;
    return [channel(5, level), channel(3, level), channel(1, level)];
  });
}

function png(width: number, height: number, pixel: (x: number, y: number) => number[]) {
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rows.set(pixel(x, y), y * stride + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function signup(app: App, email = EMAIL, name = "Screenshot User") {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: WEB_ORIGIN },
    body: JSON.stringify({ email, password: PASSWORD, name }),
  });
  if (!response.ok) throw new Error(`Fixture signup failed with ${response.status}`);
  const cookie = sessionCookieHeader(response);
  if (!cookie) throw new Error("Fixture signup did not return a session cookie");
  return cookie;
}

async function rpc<T>(
  app: App,
  cookie: string,
  procedure: string,
  body: unknown = {},
  spaceId?: string,
): Promise<T> {
  const response = await app.request(`/rpc/${procedure}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie,
      origin: WEB_ORIGIN,
      ...(spaceId ? { "x-tangow-space-id": spaceId } : {}),
    },
    body: JSON.stringify({ json: body }),
  });
  const text = await response.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (!response.ok || parsed.error) {
    throw new Error(`${procedure} ${response.status}: ${parsed.error?.message ?? text}`);
  }
  return parsed.json as T;
}

async function waitForHealth(url: string, timeoutMs: number) {
  const startedAt = Date.now();
  let lastError = "no response";
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Mobile screenshot API did not become ready: ${lastError}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
