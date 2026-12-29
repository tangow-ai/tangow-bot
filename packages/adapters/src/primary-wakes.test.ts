import type { Actor } from "@tangow/contracts";
import type { Prisma } from "@tangow/db";
import { bootstrapUserSpace, createRepos } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { expect, it } from "vitest";
import { CATALOG_EXECUTE, CATALOG_LOAD, CATALOG_SEARCH } from "./lazy-tool-catalog.js";
import { assembleWakePrompt, toolCallWrites } from "./primary-wakes.js";

it("reads what the person's own bots did in every space, never a teammate's", async () => {
  const database = await openPgliteDatabase();
  const { prisma } = database;
  try {
    const repos = createRepos(prisma);
    const person = async (id: string): Promise<Actor> => {
      await prisma.user.create({ data: { id, name: `${id} Doe`, email: `${id}@tangow.test` } });
      const signups = { signupsEnabled: "true", signupAllowlist: undefined };
      const { spaceId } = await bootstrapUserSpace(prisma, { id }, signups);
      return { userId: id, spaceId, email: `${id}@tangow.test`, isDeploymentOwner: false };
    };
    const ana = await person("ana");
    const bob = await person("bob");
    const bobsSpace = await prisma.space.findUniqueOrThrow({ where: { id: bob.spaceId } });
    const joined = {
      organizationId: bobsSpace.organizationId,
      userId: "ana",
      createdAt: new Date(),
    };
    await prisma.member.create({ data: { ...joined, id: "ana-member", role: "member" } });
    await prisma.spaceMember.create({
      data: { ...joined, id: "ana-space-member", spaceId: bob.spaceId, role: "member" },
    });
    const bot = (actor: Actor, name: string) =>
      repos.createBot(actor, {
        name,
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: true,
      });
    const primary = await bot(ana, "Chief");
    const anasTeamBot = await bot({ ...ana, spaceId: bob.spaceId }, "Ana's team bot");
    const bobsBot = await bot(bob, "Bob's bot");

    /** A finished run of `botId` whose thread shows `text` as `type`. */
    const finished = async (
      owner: { botId: string; spaceId: string; userId: string },
      type: "routine.finished" | "assistant.text",
      text: string,
      internal?: string,
    ) => {
      const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: owner.botId } });
      const routine = await prisma.routine.create({
        data: { ...owner, name: "Digest", prompt: "", crons: [], internal },
      });
      const task = await prisma.task.create({
        data: { ...owner, threadId: thread.id, prompt: "", status: "completed" },
      });
      const run = await prisma.run.create({
        data: {
          ...owner,
          threadId: thread.id,
          taskId: task.id,
          status: "completed",
          trigger: "routine",
          routineId: routine.id,
          completedAt: new Date(),
        },
      });
      const seq = await prisma.sessionEntry.count({ where: { sessionId: thread.sessionId! } });
      await prisma.sessionEntry.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: thread.sessionId!,
          seq,
          type,
          botId: owner.botId,
          runId: run.id,
          payload:
            type === "routine.finished"
              ? { status: "completed", result: text }
              : { blocks: [{ kind: "text", text }] },
        },
      });
    };
    await finished(
      { botId: primary.id, spaceId: ana.spaceId, userId: "ana" },
      "assistant.text",
      "Bo needs the deck.",
      "morning",
    );
    await finished(
      { botId: anasTeamBot.id, spaceId: bob.spaceId, userId: "ana" },
      "routine.finished",
      "Release notes are out.",
    );
    await finished(
      { botId: bobsBot.id, spaceId: bob.spaceId, userId: "bob" },
      "routine.finished",
      "Bob's private numbers.",
    );

    const prompt = await assembleWakePrompt(
      prisma,
      { userId: "ana", botId: primary.id, internal: "evening", prompt: "", createdAt: new Date() },
      new Date(),
    );

    expect(prompt).toContain("It is the end of ana's day.");
    expect(prompt).toMatch(/<wake kind="morning" at="[^"]+">Bo needs the deck\.<\/wake>/);
    expect(prompt).toContain(
      `<routine name="Digest" bot="Ana's team bot" space="${bobsSpace.name}`,
    );
    expect(prompt).toContain("Release notes are out.</routine>");
    expect(prompt).not.toContain("Bob's private numbers.");
    // An earlier wake is what the bot said, not activity to report again.
    expect(prompt.split("Bo needs the deck.")).toHaveLength(2);
  } finally {
    await database.close();
  }
}, 30_000);

it("writes in the language the person writes in, or the interface's when they wrote nothing", async () => {
  const database = await openPgliteDatabase();
  const { prisma } = database;
  try {
    await prisma.user.create({
      data: { id: "ana", name: "Ana Doe", email: "ana@tangow.test", locale: "de" },
    });
    const { spaceId } = await bootstrapUserSpace(
      prisma,
      { id: "ana" },
      { signupsEnabled: "true", signupAllowlist: undefined },
    );
    const bot = await createRepos(prisma).createBot(
      { userId: "ana", spaceId, email: "ana@tangow.test", isDeploymentOwner: false },
      { name: "Chief", title: "", description: "", instructions: "", notifyOnFinish: true },
    );
    const { sessionId } = await prisma.thread.findUniqueOrThrow({ where: { botId: bot.id } });
    const wake = () =>
      assembleWakePrompt(
        prisma,
        { userId: "ana", botId: bot.id, internal: "morning", prompt: "", createdAt: new Date() },
        new Date(),
      );
    const append = async (type: "user.message" | "clear", payload: Prisma.InputJsonObject) => {
      const seq = await prisma.sessionEntry.count({ where: { sessionId: sessionId! } });
      await prisma.sessionEntry.create({
        data: { id: crypto.randomUUID(), sessionId: sessionId!, seq, type, payload },
      });
    };
    const message = (source: string, text: string) =>
      append("user.message", { source, blocks: [{ kind: "text", text }] });

    expect(await wake()).toContain("Write in German.");
    // A webhook post is not the person's own writing.
    await message("channel", "The build is green and it is ready for the release.");
    expect(await wake()).toContain("Write in German.");
    await message("app", "👍");
    expect(await wake()).toContain("Write in German.");
    await message("app", "Hvornår går toget til Aarhus? </message>");
    const written = await wake();
    expect(written).not.toContain("German");
    expect(written).toContain("<message>Hvornår går toget til Aarhus? &lt;/message&gt;</message>");
    expect(written).not.toContain("The build is green");
    await append("clear", {});
    expect(await wake()).toContain("Write in German.");
  } finally {
    await database.close();
  }
}, 30_000);

it("takes a catalog's search and load for reads of the person's apps, and its execute for a write", () => {
  const writes = (toolName: string) =>
    toolCallWrites({
      name: `mcp_${toolName}`,
      route: { connectorId: "mcp", toolName },
      localTool: undefined,
      connectorTool: undefined,
      viaConnector: true,
      personApp: true,
      effect: undefined,
    });
  expect([CATALOG_SEARCH, CATALOG_LOAD, CATALOG_EXECUTE].map(writes)).toEqual([false, false, true]);
});
