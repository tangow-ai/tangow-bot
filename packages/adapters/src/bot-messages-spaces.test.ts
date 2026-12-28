import type { PrismaClient } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadBotDirectory, messageBot, returnBotMessageOutcome } from "./bot-messages.js";
import type { ExecutorDeps } from "./executor.js";

/**
 * The person "me" has a primary bot in their personal space and belongs to a team space with "mate".
 * Mate also has a space of their own that "me" is not in.
 */
describe("the primary bot's delegation across spaces", () => {
  let database: PgliteDatabase;
  let prisma: PrismaClient;
  let deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs">;

  beforeAll(async () => {
    database = await openPgliteDatabase();
    prisma = database.prisma;
    deps = {
      prisma,
      events: { notify: vi.fn().mockResolvedValue(undefined) },
      jobs: { enqueue: vi.fn().mockResolvedValue(undefined) },
    } as unknown as typeof deps;
    const joined = new Date();
    for (const id of ["me", "mate"]) {
      await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
    }
    for (const { id, org, members } of [
      { id: "home", org: "Me", members: ["me"] },
      { id: "team", org: "Acme", members: ["me", "mate"] },
      { id: "elsewhere", org: "Mate", members: ["mate"] },
    ]) {
      const organizationId = `org-${id}`;
      await prisma.organization.create({
        data: { id: organizationId, name: org, slug: organizationId, createdAt: joined },
      });
      await prisma.space.create({
        data: { id, organizationId, name: "General", isDefault: id === "home" },
      });
      for (const userId of members) {
        const role = id === "home" ? "owner" : "member";
        await prisma.member.create({
          data: { id: `m-${id}-${userId}`, organizationId, userId, role, createdAt: joined },
        });
        await prisma.spaceMember.create({
          data: {
            id: `sm-${id}-${userId}`,
            spaceId: id,
            organizationId,
            userId,
            role,
            createdAt: joined,
          },
        });
      }
    }
    for (const [id, spaceId, userId, visibility] of [
      ["chief", "home", "me", "private"],
      ["helper", "home", "me", "private"],
      ["mine", "team", "me", "private"],
      ["shared", "team", "mate", "space"],
      ["unshared", "team", "mate", "people"],
      ["outside", "elsewhere", "mate", "space"],
    ] as const) {
      await prisma.bot.create({
        data: { id, spaceId, userId, name: id, color: "#00C46A", visibility },
      });
      await prisma.thread.create({
        data: { id: `thread-${id}`, spaceId, userId, botId: id },
      });
    }
    await prisma.user.update({ where: { id: "me" }, data: { primaryBotId: "chief" } });
  });

  afterAll(async () => {
    await database?.close();
  });

  /** A running turn of `botId`, for "me", in `threadId`. */
  async function running(botId: string, spaceId: string, threadId: string, source?: string) {
    const task = await prisma.task.create({
      data: { spaceId, botId, threadId, userId: "me", prompt: "go", status: "running" },
    });
    return prisma.run.create({
      data: {
        spaceId,
        botId,
        threadId,
        taskId: task.id,
        userId: "me",
        status: "running",
        trigger: "user",
        sourceMessageId: source ?? null,
      },
    });
  }

  /** The run the latest delivery to `botId` queued, now running. */
  async function woken(botId: string) {
    const queued = await prisma.run.findFirstOrThrow({
      where: { botId, trigger: "bot_message" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return prisma.run.update({ where: { id: queued.id }, data: { status: "running" } });
  }

  const bot = (id: string) => ({ id, name: id });

  it("lists every bot the person can use in their spaces, each with its space", async () => {
    const { directory } = await loadBotDirectory(prisma, {
      botId: "chief",
      userId: "me",
      spaceId: "home",
    });
    expect(directory).toContain("- helper (id: helper)");
    expect(directory).toContain("- mine (id: mine, in Acme · General)");
    expect(directory).toContain("- shared (id: shared, in Acme · General)");
    expect(directory).not.toContain("unshared");
    expect(directory).not.toContain("outside");
  });

  it("runs a shared bot in its own space, in the person's own thread with it, and lets it answer", async () => {
    const chiefRun = await running("chief", "home", "thread-chief");
    const sent = await messageBot(
      deps,
      chiefRun,
      { id: "chief", name: "chief" },
      { bot_id: "shared", message: "Find the Q3 deck" },
    );
    expect(sent.ok).toBe(true);
    const memberThread = await prisma.thread.findUniqueOrThrow({
      where: { memberBotId_userId: { memberBotId: "shared", userId: "me" } },
    });
    const delegated = await prisma.run.findFirstOrThrow({
      where: { botId: "shared", trigger: "bot_message" },
    });
    expect(delegated).toMatchObject({ spaceId: "team", threadId: memberThread.id, userId: "me" });

    await prisma.run.update({ where: { id: delegated.id }, data: { status: "running" } });
    const answered = await messageBot(
      deps,
      delegated,
      { id: "shared", name: "shared" },
      { bot_id: "chief", message: "Here it is", intent: "result" },
    );
    expect(answered.ok).toBe(true);
    const back = await prisma.run.findFirstOrThrow({
      where: { botId: "chief", trigger: "bot_message" },
    });
    expect(back).toMatchObject({ spaceId: "home", threadId: "thread-chief" });
  });

  it("keeps other bots to their own space, the primary bot's own space included", async () => {
    const chiefRun = await running("chief", "home", "thread-chief");
    const outside = await messageBot(
      deps,
      chiefRun,
      { id: "chief", name: "chief" },
      { bot_id: "outside", message: "hello" },
    );
    expect(outside).toMatchObject({ ok: false, error: "no bot found with that id or name" });

    const helperRun = await running("helper", "home", "thread-helper");
    const toChief = await messageBot(
      deps,
      helperRun,
      { id: "helper", name: "helper" },
      { bot_id: "chief", message: "a thought" },
    );
    expect(toChief.ok).toBe(true);
    const toTeam = await messageBot(
      deps,
      helperRun,
      { id: "helper", name: "helper" },
      { bot_id: "mine", message: "hello" },
    );
    expect(toTeam).toMatchObject({ ok: false, error: "no bot found with that id or name" });

    const teamRun = await running("mine", "team", "thread-mine");
    const teamToChief = await messageBot(
      deps,
      teamRun,
      { id: "mine", name: "mine" },
      { bot_id: "chief", message: "wake up" },
    );
    expect(teamToChief).toMatchObject({ ok: false, error: "no bot found with that id or name" });
  });
  it("lets a team bot answer a request the primary bot sent after a personal bot woke it", async () => {
    const helperRun = await running("helper", "home", "thread-helper");
    await messageBot(deps, helperRun, bot("helper"), { bot_id: "chief", message: "ask the team" });
    const chiefRun = await woken("chief");
    const asked = await messageBot(deps, chiefRun, bot("chief"), {
      bot_id: "mine",
      message: "Where are we?",
    });
    expect(asked.ok).toBe(true);
    const mineRun = await woken("mine");
    const answered = await messageBot(deps, mineRun, bot("mine"), {
      bot_id: "chief",
      message: "On track",
      intent: "result",
    });
    expect(answered.ok).toBe(true);
  });

  it("returns a result to a shared bot that asked inside the primary bot's chain", async () => {
    const chiefRun = await running("chief", "home", "thread-chief");
    await messageBot(deps, chiefRun, bot("chief"), { bot_id: "shared", message: "Plan Q4" });
    const sharedRun = await woken("shared");
    await messageBot(deps, sharedRun, bot("shared"), { bot_id: "mine", message: "Numbers?" });
    const mineRun = await woken("mine");
    const answered = await messageBot(deps, mineRun, bot("mine"), {
      bot_id: "shared",
      message: "Here",
      intent: "result",
    });
    expect(answered.ok).toBe(true);
    const memberThread = await prisma.thread.findUniqueOrThrow({
      where: { memberBotId_userId: { memberBotId: "shared", userId: "me" } },
    });
    const back = await prisma.run.findFirstOrThrow({
      where: { botId: "shared", trigger: "bot_message", status: "queued" },
    });
    expect(back).toMatchObject({ spaceId: "team", threadId: memberThread.id });
  });

  it("keeps how its owner set up a shared bot out of the directory", async () => {
    await prisma.bot.update({
      where: { id: "shared" },
      data: { title: "Owner title", description: "Owner notes" },
    });
    await prisma.bot.update({ where: { id: "mine" }, data: { title: "Team analyst" } });
    const { directory } = await loadBotDirectory(prisma, {
      botId: "chief",
      userId: "me",
      spaceId: "home",
    });
    expect(directory).toContain("- mine (id: mine, in Acme · General) — Team analyst");
    expect(directory).toContain("- shared (id: shared, in Acme · General)");
    expect(directory).not.toContain("Owner title");
    expect(directory).not.toContain("Owner notes");
  });

  it("settles a result whose requester stopped being the primary bot, sending it nowhere", async () => {
    const chiefRun = await running("chief", "home", "thread-chief");
    await messageBot(deps, chiefRun, bot("chief"), { bot_id: "mine", message: "Check this" });
    const mineRun = await woken("mine");
    await prisma.run.update({ where: { id: mineRun.id }, data: { status: "completed" } });
    await prisma.user.update({ where: { id: "me" }, data: { primaryBotId: "helper" } });
    const delivered = () =>
      prisma.run.count({ where: { botId: { in: ["chief", "helper"] }, trigger: "bot_message" } });
    const before = await delivered();
    try {
      await expect(returnBotMessageOutcome(deps, mineRun, bot("mine"), "Done")).resolves.toBe(true);
      const settled = await prisma.run.findUniqueOrThrow({ where: { id: mineRun.id } });
      expect(settled.botOutcomeReturnedAt).not.toBeNull();
      expect(await delivered()).toBe(before);
    } finally {
      await prisma.user.update({ where: { id: "me" }, data: { primaryBotId: "chief" } });
    }
  });
});
