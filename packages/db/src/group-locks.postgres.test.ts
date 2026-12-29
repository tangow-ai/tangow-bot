import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setBotSharing } from "./bot-sharing.js";
import type { PrismaClient } from "./client.js";
import { createDb } from "./client.js";
import { clearThread } from "./events.js";
import { createGroupRepos, markThreadsUnread } from "./groups.js";
import { lockGroupMemory } from "./memories.js";
import { createBotMessageInTransaction } from "./messages.js";
import { PrimaryBotError, setPrimaryBot } from "./primary-bot.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;
const TRANSACTION = { timeout: 20_000 };

/**
 * A group thread is locked before its people's rows on every path, the order a send takes: the
 * reverse on one path deadlocks against a send or a finishing run.
 */
describePostgres("thread lock order (PostgreSQL)", () => {
  const id = `group-locks-${process.pid}-${Date.now()}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const db = createDb(databaseUrl!, { poolMax: 4 });
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.user.create({ data: { id, name: "Locks", email: `${id}@tangow.test` } });
    await prisma.organization.create({
      data: { id, name: "Locks", slug: id, createdAt: new Date() },
    });
    await prisma.space.create({ data: { id, organizationId: id, name: "General" } });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id: { startsWith: id } } });
    await close();
  });

  async function groupThread() {
    const bot = await prisma.bot.create({
      data: { spaceId: id, userId: id, name: "Ada", color: "#00C46A" },
    });
    const group = await prisma.chatGroup.create({
      data: {
        spaceId: id,
        userId: id,
        name: "Team",
        members: { create: { botId: bot.id } },
        people: { create: { userId: id } },
      },
    });
    const thread = await prisma.thread.create({
      data: { spaceId: id, userId: id, groupId: group.id },
    });
    return { threadId: thread.id, groupId: group.id, botId: bot.id };
  }

  async function waitForLockWaiter(count = 1): Promise<void> {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (row!.waiting >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("The operation never waited for the thread lock");
  }

  /** Runs `operation` while another transaction holds the thread, and reports the person row. */
  async function personRowWhileThreadHeld(
    threadId: string,
    groupId: string,
    operation: () => Promise<unknown>,
  ) {
    let locked!: () => void;
    let release!: () => void;
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
      locked();
      await released;
    }, TRANSACTION);
    await holding;
    const operated = operation();
    await waitForLockWaiter();
    const probe = await prisma.$queryRaw`
      SELECT id FROM chat_group_people WHERE "groupId" = ${groupId} FOR UPDATE NOWAIT`.then(
      () => "free",
      (error: unknown) => String(error),
    );
    release();
    await Promise.all([holder, operated]);
    return probe;
  }

  it("clears a group behind its thread lock, holding no person row a send takes later", async () => {
    const { threadId, groupId, botId } = await groupThread();

    const probe = await personRowWhileThreadHeld(threadId, groupId, () =>
      clearThread(prisma, { spaceId: id, threadId, botId, groupId, userId: id }),
    );

    expect(probe).toBe("free");
  });

  it.each([
    [
      "a bot's message",
      (threadId: string, botId: string) =>
        prisma.$transaction(
          (tx) =>
            createBotMessageInTransaction(tx, {
              threadId,
              botId,
              blocks: [{ kind: "text", text: "hi" }],
            }),
          TRANSACTION,
        ),
    ],
    [
      "a bot's activity",
      (threadId: string) =>
        prisma.$transaction((tx) => markThreadsUnread(tx, [threadId]), TRANSACTION),
    ],
  ])("marks a group unread for %s behind its thread lock", async (_, operation) => {
    const { threadId, groupId, botId } = await groupThread();

    const probe = await personRowWhileThreadHeld(threadId, groupId, () =>
      operation(threadId, botId),
    );

    expect(probe).toBe("free");
  });

  it("denies the memory lock queued behind a membership removal", async () => {
    const { groupId } = await groupThread();
    const membership = { userId: id, organizationId: id, createdAt: new Date() };
    await prisma.member.create({ data: { ...membership, id, role: "member" } });
    await prisma.spaceMember.create({ data: { ...membership, id, spaceId: id } });
    let access!: Promise<boolean>;
    await prisma.$transaction(async (tx) => {
      await tx.chatGroupPerson.deleteMany({ where: { groupId, userId: id } });
      access = prisma.$transaction((tx) =>
        lockGroupMemory(tx, { userId: id, spaceId: id }, groupId),
      );
      await waitForLockWaiter();
    }, TRANSACTION);
    expect(await access).toBe(false);
  });

  it("stops a run still being created when a second person joins", async () => {
    const guest = `${id}-guest`;
    await prisma.user.create({ data: { id: guest, name: "Ben", email: `${guest}@tangow.test` } });
    const joinedAt = { userId: guest, organizationId: id, createdAt: new Date() };
    await prisma.member.create({ data: { ...joinedAt, id: guest, role: "member" } });
    await prisma.spaceMember.create({ data: { ...joinedAt, id: guest, spaceId: id } });
    const { threadId, groupId, botId } = await groupThread();
    const owned = { spaceId: id, userId: id, botId, threadId };
    let created!: () => void;
    let release!: () => void;
    const creating = new Promise<void>((resolve) => {
      created = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const starting = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
      const task = await tx.task.create({ data: { ...owned, prompt: "Work", status: "queued" } });
      const run = await tx.run.create({
        data: { ...owned, taskId: task.id, status: "queued", trigger: "user" },
      });
      created();
      await released;
      return run.id;
    }, TRANSACTION);
    await creating;
    const joined = createGroupRepos(prisma).updateGroup(
      { spaceId: id, userId: id, email: `${id}@tangow.test`, isDeploymentOwner: false },
      { groupId, userIds: [guest] },
    );
    await waitForLockWaiter();
    release();

    const [runId, { cancelledRunIds }] = await Promise.all([starting, joined]);
    expect(cancelledRunIds).toEqual([runId]);
    expect(await prisma.run.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
      status: "cancelled",
    });
  });

  it("serializes sharing and choosing the same bot as primary", async () => {
    const owner = `${id}-owner`;
    const actor = {
      userId: owner,
      spaceId: id,
      email: `${owner}@tangow.test`,
      isDeploymentOwner: false,
    };
    await prisma.user.create({ data: { id: owner, name: "Owner", email: actor.email } });
    await prisma.space.update({ where: { id }, data: { isDefault: true } });
    const membership = {
      userId: owner,
      organizationId: id,
      createdAt: new Date(),
      role: "owner",
      id: owner,
    };
    await prisma.member.create({ data: membership });
    await prisma.spaceMember.create({ data: { ...membership, spaceId: id } });
    const { id: botId } = await prisma.bot.create({
      data: { userId: owner, spaceId: id, name: "Scout", color: "#00C46A" },
    });
    let requests!: Promise<PromiseSettledResult<unknown>[]>;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${botId} FOR UPDATE`;
      requests = Promise.allSettled([
        setBotSharing(prisma, actor, { botId, visibility: "space", userIds: [] }),
        setPrimaryBot(prisma, owner, botId),
      ]);
      await waitForLockWaiter(2);
    }, TRANSACTION);
    const results = await requests;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: owner } });
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    expect(bot.visibility).toBe(user.primaryBotId === botId ? "private" : "space");
    expect(results.filter((result) => result.status === "rejected")).toEqual([
      { status: "rejected", reason: expect.any(PrimaryBotError) },
    ]);
  });

  it("takes a bot back while a member's run of it finishes, which locks the thread first", async () => {
    const member = `${id}-member`;
    await prisma.user.create({
      data: { id: member, name: "Dana", email: `${member}@tangow.test` },
    });
    const bot = await prisma.bot.create({
      data: { spaceId: id, userId: id, name: "Ada", color: "#00C46A", visibility: "space" },
    });
    const owned = { spaceId: id, userId: member, botId: bot.id };
    const thread = await prisma.thread.create({ data: owned });
    const task = await prisma.task.create({
      data: { ...owned, threadId: thread.id, prompt: "Work", status: "running" },
    });
    const run = await prisma.run.create({
      data: {
        ...owned,
        threadId: thread.id,
        taskId: task.id,
        status: "running",
        trigger: "user",
      },
    });
    let locked!: () => void;
    let release!: () => void;
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const finishing = prisma.$transaction(async (tx) => {
      // The first side to look for a deadlock is the one Postgres ends: leave that to the unshare.
      await tx.$executeRaw`SET LOCAL deadlock_timeout = '10s'`;
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
      locked();
      await released;
      await tx.bot.update({ where: { id: bot.id }, data: { updatedAt: new Date() } });
    }, TRANSACTION);
    await holding;
    const unshared = setBotSharing(
      prisma,
      { spaceId: id, userId: id, email: `${id}@tangow.test`, isDeploymentOwner: false },
      { botId: bot.id, visibility: "private", userIds: [] },
    );
    await waitForLockWaiter();
    // A concurrent send needs this foreign-key lock to insert its task while it holds the thread.
    const canReferenceBot = await prisma.$queryRaw`
      SELECT id FROM bots WHERE id = ${bot.id} FOR KEY SHARE NOWAIT`.then(
      () => true,
      () => false,
    );
    release();

    await Promise.all([finishing, unshared]);
    expect(canReferenceBot).toBe(true);
    expect(await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "cancelled",
    });
  });
});
