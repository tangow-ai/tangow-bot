import { EncryptedSecretStore, PostgresSessionLog, ScriptedAgentRuntime } from "@tangow/adapters";
import { createDb, createThreadEvents } from "@tangow/db";
import { expect, it, onTestFinished, vi } from "vitest";
import { stopWork } from "./conversation.js";

it("stops a continuation committed while stop_work waits for the thread", async () => {
  const { prisma, pool } = createDb(process.env.DATABASE_URL!);
  const userId = crypto.randomUUID();
  const actor = {
    userId,
    spaceId: userId,
    email: `${userId}@example.test`,
    isDeploymentOwner: false,
  };
  onTestFinished(async () => {
    await prisma.organization.deleteMany({ where: { id: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    await pool.end();
  });
  await prisma.user.create({ data: { id: userId, name: "Test", email: actor.email } });
  await prisma.organization.create({
    data: { id: userId, name: "Test", slug: userId, createdAt: new Date() },
  });
  await prisma.space.create({ data: { id: userId, name: "Test", organizationId: userId } });
  const bot = await prisma.bot.create({
    data: { spaceId: userId, userId, name: "Test", color: "#000000" },
  });
  const thread = await prisma.thread.create({ data: { spaceId: userId, userId, botId: bot.id } });
  const scope = { spaceId: userId, userId, botId: bot.id, threadId: thread.id };
  const task = await prisma.task.create({ data: { ...scope, prompt: "Check", status: "running" } });
  await prisma.run.create({
    data: {
      ...scope,
      id: userId,
      externalAgentRunId: userId,
      taskId: task.id,
      status: "running",
      trigger: "external_agent",
      clientNonce: "mcp:grant:check",
    },
  });
  const locked = Promise.withResolvers<void>();
  const completing = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    locked.resolve();
    await vi.waitFor(
      async () => {
        const waiting = await tx.$queryRaw`
        SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        expect(waiting).not.toHaveLength(0);
      },
      { timeout: 3000 },
    );
    await tx.run.update({ where: { id: userId }, data: { status: "completed" } });
    await tx.task.update({ where: { id: task.id }, data: { status: "completed" } });
    const next = await tx.task.create({ data: { ...scope, prompt: "Continue", status: "queued" } });
    return tx.run.create({
      data: {
        ...scope,
        taskId: next.id,
        trigger: "follow_up",
        externalAgentRunId: userId,
        status: "queued",
      },
    });
  });
  const [next, stopped] = await Promise.all([
    completing,
    locked.promise.then(() =>
      stopWork(
        {
          actor,
          grantId: "grant",
          name: "Test",
          authorized: async () => true,
          signal: new AbortController().signal,
          connect: vi.fn(),
          memory: {
            prisma,
            secrets: [],
            runtime: new ScriptedAgentRuntime(),
            secretStore: new EncryptedSecretStore("fixture"),
          },
          sessionLog: new PostgresSessionLog(prisma),
          events: createThreadEvents(prisma),
          jobs: { cancel: async () => undefined, enqueue: vi.fn(), close: vi.fn() },
          sandbox: {} as Parameters<typeof stopWork>[0]["sandbox"],
        },
        userId,
      ),
    ),
  ]);
  expect(stopped.state).toBe("stopped");
  expect((await prisma.run.findUniqueOrThrow({ where: { id: next.id } })).status).toBe("cancelled");
  expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe(
    "completed",
  );
});
