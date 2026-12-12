import { ONCE_ROUTINE_CRON } from "@tangow/core";
import { createGroupRepos } from "@tangow/db";
import { afterEach, expect, it, vi } from "vitest";
import { startWorkerRun } from "./worker-run-fixture.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

/** The fixture's bot shared with the Space, in a group of its owner and Ana. */
async function sharedBotGroup() {
  const run = await startWorkerRun({ steps: [], computerScope: "none" });
  cleanups.push(() => run.close());
  const { prisma, bot } = run;
  const owner = bot.userId;
  const space = await prisma.space.findUniqueOrThrow({ where: { id: bot.spaceId } });
  const joined = { organizationId: space.organizationId, userId: "ana", createdAt: new Date() };
  await prisma.user.create({ data: { id: "ana", name: "Ana", email: "ana@tangow.test" } });
  await prisma.member.create({ data: { ...joined, id: "member-ana", role: "member" } });
  await prisma.spaceMember.create({
    data: { ...joined, id: "space-member-ana", spaceId: space.id, role: "member" },
  });
  await prisma.bot.update({ where: { id: bot.id }, data: { visibility: "space" } });
  const group = await prisma.chatGroup.create({
    data: {
      spaceId: space.id,
      userId: owner,
      name: "Crew",
      members: { create: { botId: bot.id } },
      people: { create: [{ userId: owner }, { userId: "ana" }] },
    },
  });
  const thread = await prisma.thread.create({
    data: { spaceId: space.id, userId: owner, groupId: group.id },
  });
  const dueAt = new Date(Date.now() - 1_000);
  const routine = (userId: string, crons = ["0 9 * * *"]) =>
    prisma.routine.create({
      data: {
        spaceId: space.id,
        botId: bot.id,
        userId,
        threadId: thread.id,
        name: "Digest",
        prompt: "Post the digest",
        crons,
        timezone: "UTC",
        active: true,
        nextRunAt: dueAt,
      },
    });
  const runsOf = (routineId: string) =>
    prisma.run.findMany({ where: { routineId }, select: { threadId: true, userId: true } });
  const actor = (userId: string) => ({
    userId,
    spaceId: space.id,
    email: `${userId}@tangow.test`,
    isDeploymentOwner: false,
  });
  return { run, owner, group, thread, dueAt, routine, runsOf, actor };
}

it("runs a person's routine on someone else's shared bot in their group, until they leave", async () => {
  const { run, group, thread, dueAt, routine, runsOf, actor } = await sharedBotGroup();
  const anas = await routine("ana");

  await run.wakeRoutine(anas.id, dueAt);
  expect(await runsOf(anas.id)).toEqual([{ threadId: thread.id, userId: "ana" }]);

  await createGroupRepos(run.prisma).leaveGroup(actor("ana"), group.id);
  expect(await run.prisma.routine.findUniqueOrThrow({ where: { id: anas.id } })).toMatchObject({
    active: false,
    nextRunAt: null,
  });
});

it("posts nowhere a routine of someone no longer in its group", async () => {
  const { run, owner, group, dueAt, routine, runsOf } = await sharedBotGroup();
  const owners = await routine(owner);
  await run.prisma.chatGroupPerson.deleteMany({ where: { groupId: group.id, userId: owner } });

  await run.wakeRoutine(owners.id, dueAt);
  expect(await runsOf(owners.id)).toEqual([]);
});

it("deletes a group's routines with the group instead of leaving them to post in the bot's chat", async () => {
  const { run, owner, group, routine, actor } = await sharedBotGroup();
  const owners = await routine(owner);
  const anas = await routine("ana");

  await createGroupRepos(run.prisma).removeGroup(actor(owner), group.id);

  expect(await run.prisma.routine.count({ where: { id: { in: [owners.id, anas.id] } } })).toBe(0);
});

/** Archives the group, wakes the routine, and returns its next slot. */
async function wakeWhileArchived(
  ctx: Awaited<ReturnType<typeof sharedBotGroup>>,
  routineId: string,
) {
  await ctx.run.prisma.chatGroup.update({
    where: { id: ctx.group.id },
    data: { archivedAt: new Date() },
  });
  await ctx.run.wakeRoutine(routineId, ctx.dueAt);
  expect(await ctx.runsOf(routineId)).toEqual([]);
  const skipped = await ctx.run.prisma.routine.findUniqueOrThrow({ where: { id: routineId } });
  expect(skipped.active).toBe(true);
  expect(skipped.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  return skipped.nextRunAt!;
}

it.each([
  ["an owner's", true],
  ["a member's", false],
])(
  "skips %s routine turn while its group is archived, and resumes in the group once restored",
  async (_who, byOwner) => {
    const ctx = await sharedBotGroup();
    const person = byOwner ? ctx.owner : "ana";
    const routine = await ctx.routine(person);
    const next = await wakeWhileArchived(ctx, routine.id);

    await ctx.run.prisma.chatGroup.update({
      where: { id: ctx.group.id },
      data: { archivedAt: null },
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(next.getTime() + 1_000));
      await ctx.run.wakeRoutine(routine.id, next);
    } finally {
      vi.useRealTimers();
    }
    expect(await ctx.runsOf(routine.id)).toEqual([{ threadId: ctx.thread.id, userId: person }]);
  },
);

it("turns off a one-time routine whose slot passes while its group is archived", async () => {
  const ctx = await sharedBotGroup();
  const once = await ctx.routine(ctx.owner, [ONCE_ROUTINE_CRON]);
  await ctx.run.prisma.chatGroup.update({
    where: { id: ctx.group.id },
    data: { archivedAt: new Date() },
  });

  await ctx.run.wakeRoutine(once.id, ctx.dueAt);

  expect(await ctx.runsOf(once.id)).toEqual([]);
  expect(await ctx.run.prisma.routine.findUniqueOrThrow({ where: { id: once.id } })).toMatchObject({
    active: false,
    nextRunAt: null,
  });
});
