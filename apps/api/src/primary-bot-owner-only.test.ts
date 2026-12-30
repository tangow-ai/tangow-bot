import { RPCHandler } from "@orpc/server/fetch";
import type { MessagingInboundMessage } from "@tangow/adapter-kit";
import {
  connectAgent,
  messageBot,
  messageConnectedAgent,
  respondAgentConnection,
} from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import {
  bootstrapUserSpace,
  createRepos,
  createThreadEvents,
  setBotSharing,
  setPrimaryBot,
  sharedBotThread,
} from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMessagingInboundHandler } from "./messaging-inbound.js";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { TeamChatBridge } from "./team-chat-bridge.js";
import { loadWebhookTarget, WEBHOOK_SECRET_KIND } from "./webhook-inbound.js";

const OWNER_ONLY = "Your primary bot only talks to you.";
const setScreenControl = vi.fn(async () => {});

let database: PgliteDatabase;
let handler: RPCHandler<never>;
let people = 0;

beforeAll(async () => {
  database = await openPgliteDatabase();
  const deps = {
    prisma: database.prisma,
    env: { agentRuntime: "worker", sandboxProvider: "fake" },
    sandbox: { setScreenControl },
    jobs: { enqueue: async () => undefined, cancel: async () => undefined },
    events: createThreadEvents(database.prisma),
    dataDir: "/tmp/tangow-primary-owner-only-test",
  } as unknown as RouterDeps;
  handler = new RPCHandler(createRouter(deps)) as RPCHandler<never>;
}, 60_000);

afterAll(() => database.close());

/** A new person, their primary bot and one more bot of theirs, each linked to a chat address. */
async function person() {
  const { prisma } = database;
  const id = `owner-only-${++people}`;
  await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
  const signups = { signupsEnabled: "true", signupAllowlist: undefined };
  const { spaceId } = await bootstrapUserSpace(prisma, { id }, signups);
  const actor: Actor = {
    userId: id,
    spaceId,
    email: `${id}@tangow.test`,
    isDeploymentOwner: false,
  };
  const repos = createRepos(prisma);
  const bot = (name: string) =>
    repos.createBot(actor, { name, title: "", description: "", instructions: "" });
  // The first bot in the personal space becomes the primary bot.
  const primary = await bot("Chief");
  const other = await bot("Scout");
  const address = `+1555000${String(people).padStart(4, "0")}`;
  const identity = await prisma.messagingIdentity.create({
    data: { provider: "sendblue", address, userId: id, spaceId, botId: primary.id },
  });
  return { actor, primary, other, address, identity };
}

/** A person whose chat address reaches a bot of theirs that is not their primary bot. */
async function personLinkedToOther() {
  const someone = await person();
  await database.prisma.messagingIdentity.update({
    where: { id: someone.identity.id },
    data: { botId: someone.other.id },
  });
  return someone;
}

async function call(actor: Actor, path: string, body: unknown) {
  const { response } = await handler.handle(
    new Request(`http://127.0.0.1/rpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: body }),
    }),
    { prefix: "/rpc", context: { actor } },
  );
  return { status: response?.status, body: (await response?.json())?.json };
}

/** The messaging inbound handler, with the runs it would start recorded instead. */
function inbound() {
  const sendUserMessage = vi.fn(async () => ({ messageId: "m", runId: null, seq: 0 }));
  const handle = createMessagingInboundHandler({
    prisma: database.prisma,
    events: { sendUserMessage, startInboundRoutineRuns: vi.fn(), notify: vi.fn(async () => {}) },
    jobs: { enqueue: async () => undefined },
    provision: () => Promise.reject(new Error("no signup")),
    openSignup: false,
    signupPolicy: { signupsEnabled: "true", signupAllowlist: undefined },
  });
  return { handle, sendUserMessage };
}

let handles = 0;
function message(
  from: string,
  content: string,
  group?: { threadId: string; participants: string[] },
): MessagingInboundMessage {
  return {
    type: "message",
    provider: "sendblue",
    handle: `handle-${++handles}`,
    threadId: group?.threadId ?? `dm-${from}`,
    isDirect: !group,
    from,
    fromLabel: null,
    channelName: group ? "Weekend" : null,
    participants: group?.participants ?? [],
    content,
    mediaUrl: null,
  };
}

const outboundTo = (identityId: string) =>
  database.prisma.messagingOutbound.findMany({ where: { identityId }, select: { body: true } });

describe("the primary bot talks only to its owner and other Tangow bots", () => {
  it("refuses sharing before moving the primary bot to another computer", async () => {
    const { actor, primary } = await person();
    const where = { id: primary.id };
    const { computerId } = await database.prisma.bot.findUniqueOrThrow({ where });
    expect(
      await call(actor, "bots/share", { botId: primary.id, visibility: "space", userIds: [] }),
    ).toMatchObject({ status: 409, body: { message: OWNER_ONLY } });
    expect(await database.prisma.bot.findUniqueOrThrow({ where })).toMatchObject({
      visibility: "private",
      computerId,
    });
  });

  it("keeps the previous primary and sharing until the owner agrees to stop sharing", async () => {
    const { actor, primary, other } = await person();
    const { prisma } = database;
    const botId = other.id;
    await setBotSharing(prisma, actor, { botId, visibility: "space", userIds: [] });

    expect(await call(actor, "bots/setPrimary", { botId })).toMatchObject({
      status: 409,
      body: { message: expect.stringMatching(/sharing/i) },
    });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } })).toMatchObject({
      primaryBotId: primary.id,
    });
    expect(await prisma.bot.findUniqueOrThrow({ where: { id: botId } })).toMatchObject({
      visibility: "space",
    });
  });

  it("ends sharing on confirmation and retries a failed screen release after commit", async () => {
    const { actor, other } = await person();
    const { prisma } = database;
    const { userId } = (await person()).actor;
    const { spaceId } = actor;
    const botId = other.id;
    const membership = { userId, organizationId: spaceId, createdAt: new Date(), role: "member" };
    await prisma.member.create({ data: { ...membership, id: userId } });
    await prisma.spaceMember.create({ data: { ...membership, id: userId, spaceId } });
    await setBotSharing(prisma, actor, { botId, visibility: "people", userIds: [userId] });
    const member = { ...actor, userId };
    const shared = await sharedBotThread(prisma, member, botId);
    const owned = { botId, userId, spaceId, threadId: shared!.thread.id };
    const task = await prisma.task.create({
      data: { ...owned, prompt: "Work", status: "running" },
    });
    const run = await prisma.run.create({
      data: { ...owned, taskId: task.id, status: "waiting_takeover", trigger: "user" },
    });
    const routine = await prisma.routine.create({
      data: {
        ...owned,
        name: "Check",
        prompt: "Work",
        crons: [],
        active: true,
        nextRunAt: new Date(),
      },
    });
    const computerId = shared!.bot.computerId!;
    await prisma.computer.update({
      where: { id: computerId },
      data: {
        controlHolder: "user",
        providerRef: "fixture-computer",
        controlRunId: run.id,
        controlBotId: botId,
        controlLeaseId: "lease",
      },
    });
    const lease = await prisma.computerExecutionLease.create({
      data: { botId, computerId, runId: run.id, expiresAt: new Date(Date.now() + 60_000) },
    });

    const confirm = () => call(actor, "bots/setPrimary", { botId, stopSharing: true });
    setScreenControl.mockRejectedValueOnce(new Error("Screen unavailable"));
    expect((await confirm()).status).toBe(500);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } })).toMatchObject({
      primaryBotId: botId,
    });
    expect(await prisma.botShare.count({ where: { botId } })).toBe(0);
    expect(await sharedBotThread(prisma, member, botId)).toBeNull();
    expect(await prisma.thread.findUnique({ where: { id: owned.threadId } })).not.toBeNull();
    expect(await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "cancelled",
    });
    expect(await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } })).toMatchObject({
      active: false,
      nextRunAt: null,
    });
    expect(
      await prisma.computerExecutionLease.findUniqueOrThrow({ where: { id: lease.id } }),
    ).toMatchObject({ expiresAt: new Date(0) });
    expect(await prisma.computer.findUniqueOrThrow({ where: { id: computerId } })).toMatchObject({
      controlHolder: "user",
    });

    expect((await confirm()).status).toBe(200);
    expect(setScreenControl).toHaveBeenCalledTimes(2);
    expect(await prisma.computer.findUniqueOrThrow({ where: { id: computerId } })).toMatchObject({
      controlHolder: "none",
    });
  });

  it("joins no group chat, and hears none it was already in", async () => {
    const { prisma } = database;
    const ana = await person();
    const bob = await personLinkedToOther();
    const { handle, sendUserMessage } = inbound();
    const group = { threadId: `group-${ana.address}`, participants: [ana.address, bob.address] };

    await handle(message(bob.address, "Hi all", group));
    const anaMember = await prisma.messagingChannelMember.findFirstOrThrow({
      where: { identityId: ana.identity.id },
    });
    expect(await outboundTo(ana.identity.id)).toEqual([]);
    expect(await outboundTo(bob.identity.id)).toHaveLength(1);

    const approve = await call(ana.actor, "messaging/channels/respond", {
      membershipId: anaMember.id,
      accept: true,
    });
    expect(approve).toMatchObject({ status: 409, body: { message: OWNER_ONLY } });

    await handle(message(ana.address, "YES"));
    expect(
      await prisma.messagingChannelMember.findUniqueOrThrow({ where: { id: anaMember.id } }),
    ).toMatchObject({ status: "declined" });
    expect(await outboundTo(ana.identity.id)).toEqual([{ body: OWNER_ONLY }]);
    expect(sendUserMessage).not.toHaveBeenCalled();

    // A membership approved before, or before the bot became primary, no longer delivers.
    await prisma.messagingChannelMember.updateMany({
      where: { channelId: anaMember.channelId },
      data: { status: "approved" },
    });
    await handle(message(bob.address, "Dinner at eight?", group));
    expect(sendUserMessage).toHaveBeenCalledTimes(1);
    expect(sendUserMessage).toHaveBeenCalledWith(expect.objectContaining({ botId: bob.other.id }));
  });

  it("opens no agent connection, and delivers none that exists", async () => {
    const { prisma } = database;
    const ana = await person();
    const bob = await personLinkedToOther();
    const deps = {
      prisma,
      events: { sendUserMessage: vi.fn(), notify: vi.fn(async () => {}) },
      jobs: { enqueue: async () => undefined },
    };
    const run = (botId: string, owner: Actor) => ({
      id: "run-1",
      spaceId: owner.spaceId,
      threadId: "thread-1",
      botId,
      userId: owner.userId,
    });
    const bobsBot = { id: bob.other.id, name: "Scout" };
    const anasBot = { id: ana.primary.id, name: "Chief" };

    expect(
      await connectAgent(deps, run(bobsBot.id, bob.actor), bobsBot, { address: ana.address }),
    ).toEqual({ ok: false, error: "no agent can be reached at that address" });
    expect(
      await connectAgent(deps, run(anasBot.id, ana.actor), anasBot, { address: bob.address }),
    ).toMatchObject({ ok: false });
    expect(
      await prisma.agentConnection.count({
        where: { OR: [{ targetBotId: anasBot.id }, { requesterBotId: anasBot.id }] },
      }),
    ).toBe(0);

    const pending = await prisma.agentConnection.create({
      data: { requesterBotId: bobsBot.id, targetBotId: anasBot.id, status: "pending" },
    });
    expect(
      await call(ana.actor, "messaging/connections/respond", {
        connectionId: pending.id,
        accept: true,
      }),
    ).toMatchObject({ status: 409, body: { message: OWNER_ONLY } });

    await prisma.agentConnection.update({
      where: { id: pending.id },
      data: { status: "approved" },
    });
    expect(
      await messageConnectedAgent(deps, run(bobsBot.id, bob.actor), bobsBot, {
        address: ana.address,
        message: "Lunch?",
      }),
    ).toEqual({ ok: false, error: "no agent can be reached at that address" });
    expect(await prisma.run.count({ where: { botId: anasBot.id } })).toBe(0);
  });

  it("lets no one approve a connection it asked for before becoming primary", async () => {
    const { prisma } = database;
    const ana = await personLinkedToOther();
    const bob = await personLinkedToOther();
    const pending = await prisma.agentConnection.create({
      data: { requesterBotId: ana.other.id, targetBotId: bob.other.id, status: "pending" },
    });
    await setPrimaryBot(prisma, ana.actor.userId, ana.other.id);
    const deps = {
      prisma,
      events: { sendUserMessage: vi.fn(), notify: vi.fn(async () => {}) },
      jobs: { enqueue: async () => undefined },
    };
    const bobsRun = {
      id: "run-1",
      spaceId: bob.actor.spaceId,
      threadId: "thread-1",
      botId: bob.other.id,
      userId: bob.actor.userId,
    };

    expect(
      await respondAgentConnection(
        deps,
        bobsRun,
        { id: bob.other.id, name: "Scout" },
        {
          accept: true,
        },
      ),
    ).toMatchObject({ ok: false });
    expect(
      await prisma.agentConnection.findUniqueOrThrow({ where: { id: pending.id } }),
    ).toMatchObject({ status: "pending" });

    await inbound().handle(message(bob.address, "YES"));
    expect(
      await prisma.agentConnection.findUniqueOrThrow({ where: { id: pending.id } }),
    ).toMatchObject({ status: "declined" });
    expect(await outboundTo(bob.identity.id)).toEqual([{ body: "Connection declined." }]);
    expect(await outboundTo(ana.identity.id)).toEqual([]);
  });

  it("gets no webhook, and an existing one stops reaching it", async () => {
    const { prisma } = database;
    const ana = await person();

    for (const path of ["bots/webhookSecret", "bots/rotateWebhookSecret"]) {
      expect(await call(ana.actor, path, { botId: ana.primary.id })).toMatchObject({
        status: 409,
        body: { message: OWNER_ONLY },
      });
    }

    const secret = await prisma.secret.create({
      data: {
        userId: ana.actor.userId,
        spaceId: ana.actor.spaceId,
        kind: WEBHOOK_SECRET_KIND,
        ciphertext: "sealed",
      },
    });
    await prisma.bot.update({
      where: { id: ana.primary.id },
      data: { webhookSecretId: secret.id },
    });
    const secrets = { load: () => "key" } as never;
    expect(await loadWebhookTarget({ prisma, secrets }, ana.primary.id)).toBeNull();
  });

  it("is never the team chat bot, even once a bridge runs", async () => {
    const { prisma } = database;
    const ana = await person();
    const bridge = (botId: string) =>
      new TeamChatBridge({
        prisma,
        events: { sendUserMessage: vi.fn() },
        jobs: { enqueue: async () => undefined },
        send: vi.fn(),
        providerId: "slack",
        botId,
        reconcileIntervalMs: 60_000,
      });

    await expect(bridge(ana.primary.id).start()).rejects.toThrow(OWNER_ONLY);

    const running = bridge(ana.other.id);
    await running.start();
    try {
      await setPrimaryBot(prisma, ana.actor.userId, ana.other.id);
      await expect(
        running.receive({
          eventId: "event-1",
          workspaceId: "T1",
          kind: "mention",
          conversationKey: "C1",
          conversationId: "slack:C1",
          replyThreadId: null,
          senderId: "U2",
          senderName: "Bo",
          content: "Status?",
        }),
      ).rejects.toThrow(OWNER_ONLY);
      expect(await prisma.externalConversation.count({ where: { botId: ana.other.id } })).toBe(0);
    } finally {
      await running.stop();
    }
  });

  it("drops a team chat backlog once its bot becomes primary", async () => {
    const { prisma } = database;
    const ana = await person();
    const sendUserMessage = vi.fn();
    const bridge = new TeamChatBridge({
      prisma,
      events: { sendUserMessage },
      jobs: { enqueue: async () => undefined },
      send: vi.fn(),
      providerId: "slack",
      botId: ana.other.id,
      reconcileIntervalMs: 60_000,
    });
    await bridge.start();
    try {
      // A message still waiting for its run when the bot becomes primary.
      const conversation = await prisma.externalConversation.create({
        data: {
          provider: "slack",
          workspaceId: "T1",
          externalKey: "C1",
          conversationId: "slack:C1",
          spaceId: ana.actor.spaceId,
          botId: ana.other.id,
          userId: ana.actor.userId,
          thread: { create: { spaceId: ana.actor.spaceId, userId: ana.actor.userId } },
        },
      });
      const waiting = await prisma.externalMessage.create({
        data: {
          externalConversationId: conversation.id,
          providerEventId: "event-1",
          kind: "mention",
          senderId: "U2",
          senderName: "Bo",
          content: "Status?",
        },
      });
      await setPrimaryBot(prisma, ana.actor.userId, ana.other.id);

      await bridge.reconcileOnce();

      expect(sendUserMessage).not.toHaveBeenCalled();
      expect(
        await prisma.externalMessage.findUniqueOrThrow({ where: { id: waiting.id } }),
      ).toMatchObject({ status: "ignored" });
    } finally {
      await bridge.stop();
    }
  });

  it("still hears its owner's own chat app and the person's other bots", async () => {
    const { prisma } = database;
    const ana = await person();
    const { handle, sendUserMessage } = inbound();

    await handle(message(ana.address, "What's on today?"));
    expect(sendUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({ botId: ana.primary.id, prompt: "What's on today?" }),
    );

    const scoutThread = await prisma.thread.findUniqueOrThrow({ where: { botId: ana.other.id } });
    const task = await prisma.task.create({
      data: {
        spaceId: ana.actor.spaceId,
        botId: ana.other.id,
        threadId: scoutThread.id,
        userId: ana.actor.userId,
        prompt: "",
        status: "running",
      },
    });
    const scoutRun = await prisma.run.create({
      data: {
        spaceId: ana.actor.spaceId,
        botId: ana.other.id,
        threadId: scoutThread.id,
        taskId: task.id,
        userId: ana.actor.userId,
        status: "running",
        trigger: "user",
      },
    });
    const sent = await messageBot(
      {
        prisma,
        events: { notify: vi.fn(async () => {}) },
        jobs: { enqueue: async () => undefined },
      } as unknown as Parameters<typeof messageBot>[0],
      scoutRun,
      { id: ana.other.id, name: "Scout" },
      { bot_id: ana.primary.id, message: "The report is ready." },
    );
    expect(sent).toMatchObject({ ok: true });
    expect(
      await prisma.run.findFirst({ where: { botId: ana.primary.id, trigger: "bot_message" } }),
    ).not.toBeNull();
  });
});
