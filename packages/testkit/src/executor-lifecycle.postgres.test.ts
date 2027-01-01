import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRuntimeEvent } from "@tangow/adapter-kit";
import { approvalEffectKey } from "@tangow/core/node/approval-effect-key";
import { createThreadEvents, createThreadMessage } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { createApp } from "../../../apps/api/src/app.ts";
import { MEMORY_CASES } from "./evals/memory/cases.js";
import { memorySeed } from "./evals/memory/conversation.js";

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;

describeIntegration("run executor lifecycle", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  const dataDir = mkdtempSync(path.join(tmpdir(), "tangow-executor-lifecycle-"));
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    const { createApp } = await import("../../../apps/api/src/app.ts");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
    });
  });

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("allows only one worker to claim a queued run", async () => {
    const seeded = await seedRun("concurrent", "write a file that says one-claim");

    await Promise.all([
      handles.executor.continueRun(seeded.run.id, "worker-a"),
      handles.executor.continueRun(seeded.run.id, "worker-b"),
    ]);

    const [run, attempts] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findMany({ where: { runId: seeded.run.id } }),
    ]);
    expect(run.status).toBe("completed");
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ fence: 1, status: "completed" });
  });

  it("reclaims an expired running lease with a higher fence", async () => {
    const seeded = await seedRun("expired", "write a file that says recovered", {
      status: "running",
      leaseOwner: "dead-worker",
      leaseFence: 7,
      leaseExpiresAt: new Date(Date.now() - 60_000),
      startedAt: new Date(Date.now() - 120_000),
    });

    await handles.executor.continueRun(seeded.run.id, "recovery-worker");

    const [run, attempts] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findMany({ where: { runId: seeded.run.id } }),
    ]);
    expect(run.status).toBe("completed");
    expect(run.leaseFence).toBe(8);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ fence: 8, status: "completed" });
  });

  it.each(["completed", "cancelled"])("does not rerun a %s run", async (status) => {
    const seeded = await seedRun(`terminal-${status}`, "write a destination record", {
      status,
      completedAt: new Date(),
    });
    const recordsBefore = handles.connector.records.length;

    await handles.executor.continueRun(seeded.run.id, "late-worker");

    expect(await handles.prisma.attempt.count({ where: { runId: seeded.run.id } })).toBe(0);
    expect(handles.connector.records).toHaveLength(recordsBefore);
    await expect(
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
    ).resolves.toMatchObject({ status });
  });

  it("records an uncertain result without replaying an interrupted external effect", async () => {
    const prompt = "write this to the destination crm as a note";
    const seeded = await seedRun("uncertain-effect", prompt);
    const args = { collection: "notes", title: "Tangow result", body: prompt };
    const executionId = approvalEffectKey(seeded.run.id, "destination.write", args);
    await handles.prisma.externalEffect.create({
      data: {
        spaceId: seeded.me.spaceId,
        runId: seeded.run.id,
        kind: "destination.write",
        idempotencyKey: executionId,
        status: "executing",
        request: args,
      },
    });
    const recordsBefore = handles.connector.records.length;

    await handles.executor.continueRun(seeded.run.id, "retry-worker");

    const [run, attempt, effect] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findFirstOrThrow({ where: { runId: seeded.run.id } }),
      handles.prisma.externalEffect.findUniqueOrThrow({ where: { idempotencyKey: executionId } }),
    ]);
    expect(run).toMatchObject({ status: "completed", error: null });
    expect(attempt).toMatchObject({ status: "completed", error: null });
    expect(effect).toMatchObject({
      status: "uncertain",
      result: expect.objectContaining({ uncertain: true }),
    });
    expect(handles.connector.records).toHaveLength(recordsBefore);
    expect(
      await handles.prisma.event.count({
        where: { runId: seeded.run.id, type: "effect.reconciled" },
      }),
    ).toBe(1);
  });

  it("recreates the approval pause when an intended effect was interrupted before the card", async () => {
    const prompt = "write this to the destination crm as a note";
    const seeded = await seedRun("interrupted-before-approval", prompt);
    const args = { collection: "notes", title: "Tangow result", body: prompt };
    const executionId = approvalEffectKey(seeded.run.id, "destination.write", args);
    const effect = await handles.prisma.externalEffect.create({
      data: {
        spaceId: seeded.me.spaceId,
        runId: seeded.run.id,
        kind: "destination.write",
        idempotencyKey: executionId,
        status: "intended",
        request: args,
      },
    });
    await handles.prisma.actionApprovalRule.create({
      data: {
        spaceId: seeded.me.spaceId,
        createdByUserId: seeded.me.userId,
        effect: "require_approval",
        matchKind: "tool",
        matchValue: "destination.write",
      },
    });
    const recordsBefore = handles.connector.records.length;

    await handles.executor.continueRun(seeded.run.id, "retry-worker");

    const [run, attempt, request] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findFirstOrThrow({ where: { runId: seeded.run.id } }),
      handles.prisma.sessionEntry.findFirstOrThrow({
        where: { runId: seeded.run.id, type: "effect.requested" },
        orderBy: { seq: "desc" },
      }),
    ]);
    expect(run.status).toBe("waiting_input");
    expect(attempt.status).toBe("waiting_input");
    expect(request.payload).toMatchObject({
      effectId: effect.id,
      card: { kind: "ask", approvalEffectId: effect.id, status: "pending" },
    });
    expect(handles.connector.records).toHaveLength(recordsBefore);
  });

  it("fences concurrent terminal commits so only one final message is durable", async () => {
    const seeded = await seedRun("terminal-fence", "finish once", {
      status: "running",
      leaseOwner: "terminal-worker",
      leaseFence: 4,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 4, status: "running" },
    });
    const events = createThreadEvents(handles.prisma);
    const input = {
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      runId: seeded.run.id,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      leaseOwner: "terminal-worker",
      leaseFence: 4,
      outcome: "completed" as const,
      blocks: [{ kind: "text" as const, text: "the one final answer" }],
    };

    const results = await Promise.all([events.finalizeRun(input), events.finalizeRun(input)]);

    expect(results.filter((result) => result === false)).toHaveLength(1);
    expect(results.filter(Boolean)).toEqual([{ continuationRunId: null }]);
    const [run, storedAttempt, task, entries, terminalEvents] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } }),
      handles.prisma.task.findUniqueOrThrow({ where: { id: seeded.task.id } }),
      handles.prisma.sessionEntry.findMany({
        where: { runId: seeded.run.id, type: { in: ["assistant.text", "run.finished"] } },
        orderBy: { seq: "asc" },
      }),
      handles.prisma.event.findMany({
        where: { runId: seeded.run.id, type: "run.completed" },
      }),
    ]);
    expect(run).toMatchObject({ status: "completed", leaseOwner: null, leaseExpiresAt: null });
    expect(storedAttempt.status).toBe("completed");
    expect(task.status).toBe("completed");
    expect(entries.map((entry) => entry.type)).toEqual(["assistant.text"]);
    expect(terminalEvents).toHaveLength(1);
  });

  it("rolls back every terminal write when the atomic commit fails", async () => {
    const seeded = await seedRun("terminal-rollback", "do not partially finish", {
      status: "running",
      leaseOwner: "rollback-worker",
      leaseFence: 9,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 9, status: "running" },
    });
    const events = createThreadEvents(handles.prisma);

    await expect(
      events.finalizeRun({
        spaceId: seeded.me.spaceId,
        threadId: seeded.thread.id,
        botId: seeded.bot.id,
        runId: seeded.run.id,
        taskId: seeded.task.id,
        attemptId: "missing-attempt",
        leaseOwner: "rollback-worker",
        leaseFence: 9,
        outcome: "completed",
        blocks: [{ kind: "text", text: "must roll back" }],
      }),
    ).rejects.toThrow();

    await expect(
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
    ).resolves.toMatchObject({ status: "running", leaseOwner: "rollback-worker" });
    await expect(
      handles.prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } }),
    ).resolves.toMatchObject({ status: "running", finishedAt: null });
    await expect(
      handles.prisma.task.findUniqueOrThrow({ where: { id: seeded.task.id } }),
    ).resolves.toMatchObject({ status: "queued" });
    expect(await handles.prisma.sessionEntry.count({ where: { runId: seeded.run.id } })).toBe(0);
    expect(await handles.prisma.event.count({ where: { runId: seeded.run.id } })).toBe(0);
  });

  it.each(["primary", "secondary", "webhook", "wake"])(
    "scopes space memory choices, recall and corrections on a %s run",
    async (mode) => {
      const { me, bot, thread, run, cookie } = await seedRun(`spaces-${mode}`, "Check the room");
      const { prisma, executor } = handles;
      await rpc(cookie, "models/connect", {
        provider: "scripted",
        modelId: "scripted",
        apiKey: "fake-model-key",
      });
      const { userId } = me;
      if (mode !== "secondary")
        await prisma.user.update({ where: { id: userId }, data: { primaryBotId: bot.id } });
      const message = await createThreadMessage(prisma, {
        threadId: thread.id,
        role: "user",
        blocks: [{ kind: "text", text: "Check the room" }],
      });
      const wake =
        mode === "wake"
          ? await prisma.routine.create({
              data: {
                userId,
                spaceId: me.spaceId,
                botId: bot.id,
                name: "Check",
                internal: "morning",
                prompt: "Check",
                crons: [],
              },
            })
          : null;
      await prisma.run.update({
        where: { id: run.id },
        data: {
          requireToolApproval: false,
          sourceMessageId: wake ? null : message.id,
          routineId: wake?.id,
          trigger: wake ? "routine" : mode === "webhook" ? "webhook" : "user",
        },
      });
      const { organizationId } = await prisma.space.update({
        where: { id: me.spaceId },
        data: { name: "Personal" },
      });
      const studio = await rpc<{ id: string }>(cookie, "spaces/create", { name: "Studio" });
      const second = await rpc<{ id: string }>(cookie, "spaces/create", { name: "Studio" });
      const spaceId = studio.id;
      const label = `Studio (${spaceId})`;
      const otherLabel = `Studio (${second.id})`;
      const id = mode.slice(0, 8);
      await prisma.memory.create({ data: { id, spaceId, userId, text: "Room 1" } });
      const colleague = await prisma.bot.create({
        data: { userId, spaceId, name: "Proofs", color: "blue" },
      });
      await prisma.thread.create({ data: { userId, spaceId, botId: colleague.id } });
      const fact = await prisma.memory.create({
        data: {
          id: `bot-${mode.slice(0, 4)}`,
          spaceId,
          userId,
          botId: colleague.id,
          text: "Room 3 upstairs",
        },
      });
      if (mode === "primary") {
        const other = "teammate";
        const createdAt = new Date();
        await prisma.user.create({
          data: { id: other, name: "Test", email: "other@example.test" },
        });
        await prisma.member.create({
          data: { id: other, userId: other, organizationId, role: "member", createdAt },
        });
        await prisma.spaceMember.create({
          data: { id: other, userId: other, organizationId, spaceId, createdAt },
        });
        await prisma.memory.createMany({
          data: [
            { id: "other", spaceId, userId: other, text: "Room 2" },
            { id: "shared", spaceId, botId: colleague.id, text: "Room 4" },
          ],
        });
      }

      const descriptor = handles.runtime.describe();
      const describe = vi.spyOn(handles.runtime, "describe").mockReturnValue({
        ...descriptor,
        capabilities: { ...descriptor.capabilities, scripted: false, streaming: false },
      });
      let properties: Record<string, unknown> | undefined;
      let sources: unknown;
      let matches: unknown;
      const hints: unknown[] = [];
      let movedSpace: string | null | undefined;
      const denied: unknown[] = [];
      const runtime = vi
        .spyOn(handles.runtime, "run")
        .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
          if (request.answer) {
            const { history } = JSON.parse(request.prompt);
            if (history.length === 1) matches = history[0].result.lines;
            yield {
              type: "done",
              answer: [
                { name: "memory_grep", value: { in: "memories", pattern: "Room" } },
                { name: "memory_read", value: { id } },
                { name: "memory_read", value: { id: fact.id } },
                { name: "finish", value: { answer: "Checked", sources: [id, fact.id] } },
              ][history.length]!,
            };
            return;
          }
          properties = request.tools.find((t) => t.name === "remember")?.inputSchema
            .properties as Record<string, unknown>;
          let call = 0;
          const save = (content: string, args: Record<string, unknown>) =>
            request.executeTool!("remember", { content, ...args }, String(++call)) as Promise<{
              id?: string;
              error?: string;
            }>;
          const here = { about: "space", space: label };
          sources = await request.executeTool!("recall", { question: "Which room?" }, "lookup");
          if (mode !== "primary") {
            const extra = await save("Extra", here);
            if (mode !== "secondary") denied.push(extra);
            denied.push(
              await save("Edited", { replaces: id }),
              await save("Edited", { replaces: fact.id }),
            );
          } else {
            denied.push(
              await save("Missing", { about: "space" }),
              await save("Wrong", { about: "user", space: label }),
            );
            for (const replaces of ["other", "shared"])
              denied.push(await save("Edited", { replaces }));
            denied.push(
              await save("Move", { replaces: fact.id, about: "bot" }),
              await save("Move", { replaces: fact.id, ...here }),
            );
            for (const level of [{}, { about: "user" }, here])
              hints.push(await save("Room 5 upstairs", level));
            const correction = await save("Room 5 upstairs", { replaces: fact.id });
            const first = await save("First", here);
            const corrected = await save("Corrected", { replaces: first.id });
            const moved = await save("Moved", { about: "space", space: otherLabel, replaces: id });
            movedSpace = (await prisma.memory.findUniqueOrThrow({ where: { id: moved.id } }))
              .spaceId;
            await save("Everywhere", { about: "user", space: null, replaces: moved.id });
            await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId, userId } } });
            await prisma.space.update({
              where: { id: second.id },
              data: { deletingAt: new Date() },
            });
            for (const space of [label, otherLabel])
              denied.push(await save("Lost", { about: "space", space }));
            denied.push(
              await save("Stale", { replaces: corrected.id, about: "user" }),
              await save("Lost", { replaces: correction.id }),
            );
          }
          yield { type: "done", text: "Checked" };
        });
      try {
        await executor.continueRun(run.id, "worker");
      } finally {
        runtime.mockRestore();
        describe.mockRestore();
      }
      expect(denied).toHaveLength(mode === "primary" ? 10 : mode === "secondary" ? 2 : 3);
      for (const result of denied) expect(result).toHaveProperty("error");
      const rows = await prisma.memory.findMany({
        where: { spaceId: { in: [studio.id, second.id] } },
      });
      const evidence = [
        { id, author: `memory: ${label}`, excerpt: "Room 1" },
        { id: fact.id, author: "memory: Proofs", excerpt: "Room 3 upstairs" },
      ];
      if (mode === "primary" || wake) {
        expect(matches).toEqual(
          expect.arrayContaining(evidence.map((row) => expect.objectContaining(row))),
        );
        expect(matches).toHaveLength(2);
        expect(sources).toMatchObject({ sources: evidence });
      }
      if (mode !== "primary") {
        expect(properties ?? {}).not.toHaveProperty("space");
        if (!wake)
          expect(sources).toMatchObject(
            mode === "webhook" ? { error: expect.any(String) } : { sources: [] },
          );
        expect(rows.map((row) => row.text).sort()).toEqual(["Room 1", "Room 3 upstairs"]);
        if (mode === "secondary")
          expect(await prisma.memory.findMany({ where: { userId, text: "Extra" } })).toMatchObject([
            { spaceId: me.spaceId, botId: null },
          ]);
        return;
      }
      expect(properties?.space).toMatchObject({
        enum: expect.arrayContaining(["Personal", label, otherLabel]),
      });
      expect(hints).toMatchObject(Array(3).fill({ similar: [{ id: fact.id }] }));
      expect(
        await prisma.memory.findMany({ where: { userId, text: "Room 5 upstairs" } }),
      ).toMatchObject([{ botId: colleague.id }]);
      expect(movedSpace).toBe(second.id);
      const replacement = rows.find((row) => row.text === "Room 5 upstairs")!;
      expect(replacement).toMatchObject({
        userId,
        spaceId,
        botId: colleague.id,
        sourceThreadId: thread.id,
        sourceMessageId: message.id,
      });
      expect(rows.find((row) => row.id === fact.id)?.replacedById).toBe(replacement.id);
      expect(rows.map((row) => row.text).sort()).toEqual([
        "Corrected",
        "First",
        "Room 2",
        "Room 3 upstairs",
        "Room 4",
        "Room 5 upstairs",
      ]);
      const corrected = rows.find((row) => row.text === "Corrected")!;
      expect(corrected).toMatchObject({
        userId,
        spaceId,
        botId: null,
        sourceThreadId: thread.id,
        sourceMessageId: message.id,
      });
      expect(rows.find((row) => row.text === "First")?.replacedById).toBe(corrected.id);
      expect(await prisma.memory.findMany({ where: { userId, spaceId: null } })).toMatchObject([
        { text: "Everywhere" },
      ]);
    },
  );

  it.each([
    { about: "bot", overflow: false },
    { about: "bot", overflow: true },
    { about: "space", overflow: true },
    { about: "edit", overflow: true },
  ])(
    "suggests only omitted memories at the saved level ($about, overflow $overflow)",
    async ({ about, overflow }) => {
      const { me, bot, run, cookie } = await seedRun(
        `similar-${about}-${overflow}`,
        "Change the review room",
      );
      await rpc(cookie, "models/connect", {
        provider: "scripted",
        modelId: "scripted",
        apiKey: "fake-model-key",
      });
      const { prisma, executor } = handles;
      if (about !== "bot")
        await prisma.user.update({ where: { id: me.userId }, data: { primaryBotId: bot.id } });
      if (about === "edit") await rpc(cookie, "spaces/create", { name: "Studio" });
      const item = MEMORY_CASES.find(({ id }) => id === "E6FR")!;
      const target = item.target!;
      const content = "Amandier — La revue du mardi se tient en salle 24.";
      const rows = memorySeed({
        ...item.input,
        memories: [
          { scope: "bot", text: "Amandier — Le budget est suivi en euros." },
          { scope: "bot", text: "Amandier — La revue du mardi se tient en salle 8." },
          ...(overflow ? item.input.memories! : [{ scope: "bot" as const, text: target }]),
          { scope: "bot", text: "Amandier — La revue du lundi se tient en salle 12." },
        ],
      });
      const stale = rows[1]!;
      const old = rows.find((row) => row.text === target)!;
      const visible = rows.at(-1)!;
      const level = {
        userId: me.userId,
        spaceId: me.spaceId,
        botId: about === "bot" ? bot.id : null,
      };
      await prisma.memory.createMany({
        data: [
          ...rows.map(({ id, text, createdAt }) => ({ ...level, id, text, createdAt })),
          {
            spaceId: me.spaceId,
            botId: bot.id,
            id: overflow ? `t-${about}` : "t-fits",
            text: target,
          },
        ],
      });
      const descriptor = handles.runtime.describe();
      const describe = vi.spyOn(handles.runtime, "describe").mockReturnValue({
        ...descriptor,
        capabilities: { ...descriptor.capabilities, scripted: false, streaming: false },
      });
      let prompt = "";
      let rememberSchema: unknown;
      const results: unknown[] = [];
      const runtime = vi
        .spyOn(handles.runtime, "run")
        .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
          prompt = request.prompt;
          rememberSchema = request.tools.find((tool) => tool.name === "remember")?.inputSchema;
          await prisma.memory.update({
            where: { id: stale.id },
            data: { replacedById: visible.id },
          });
          const args = about === "edit" ? { content, replaces: visible.id } : { content, about };
          const first = (await request.executeTool!("remember", args, "save")) as {
            similar?: { id: string }[];
          };
          results.push(first);
          const match = first.similar?.[0];
          if (match)
            results.push(
              await request.executeTool!("remember", { content, replaces: match.id }, "replace"),
            );
          yield { type: "done", text: "Done" };
        });
      try {
        await executor.continueRun(run.id, "worker");
      } finally {
        runtime.mockRestore();
        describe.mockRestore();
      }
      expect(prompt).toContain(visible.text);
      if (about === "space") expect(rememberSchema).not.toHaveProperty("properties.space");
      const saved = await prisma.memory.findMany({
        where: { ...level, text: content, replacedById: null },
      });
      expect(saved).toHaveLength(1);
      const id = saved[0]!.id;
      if (!overflow) {
        expect(prompt).toContain(target);
        expect(results).toEqual([{ id }]);
        return;
      }
      expect(prompt).not.toContain(target);
      expect(results).toEqual([
        {
          id,
          ...(about === "edit" && { replaced: visible.text }),
          similar: [{ id: old.id, date: "2026-01-01", text: target }],
          hint: expect.stringContaining("replaces"),
        },
        { id, replaced: target },
      ]);
      expect(await prisma.memory.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
        replacedById: id,
      });
    },
  );

  it.each(["card", "composer"])("sources a memory after a %s reply", async (via) => {
    const { me, bot, thread, run, cookie } = await seedRun(`source-${via}`, "Start");
    await rpc(cookie, "models/connect", {
      provider: "scripted",
      modelId: "scripted",
      apiKey: "fake-model-key",
    });
    const { prisma, executor } = handles;
    const events = createThreadEvents(prisma);
    const original = await createThreadMessage(prisma, {
      threadId: thread.id,
      role: "user",
      blocks: [{ kind: "text", text: "Start" }],
    });
    await prisma.run.update({ where: { id: run.id }, data: { sourceMessageId: original.id } });
    const descriptor = handles.runtime.describe();
    const describe = vi.spyOn(handles.runtime, "describe").mockReturnValue({
      ...descriptor,
      capabilities: { ...descriptor.capabilities, scripted: false, streaming: false },
    });
    let latest: string | undefined;
    const runtime = vi
      .spyOn(handles.runtime, "run")
      .mockImplementation(async function* (request): AsyncIterable<AgentRuntimeEvent> {
        if (!latest) {
          const send = (text: string, trigger: "user" | "webhook") =>
            events.sendUserMessage({
              ...me,
              botId: bot.id,
              threadId: thread.id,
              prompt: text,
              trigger,
              blocks: [{ kind: "text", text }],
            });
          latest = (await send("Use metric", "user")).messageId;
          const first = await request.claimSteering!([]);
          await request.executeTool!(
            "remember",
            { content: "Units", sourceMessageId: original.id },
            "trusted",
          );
          await send("Outside", "webhook");
          await request.claimSteering!(first.map((item) => item.id));
          await request.executeTool!(
            "remember",
            { content: "Metric", sourceMessageId: original.id },
            "first",
          );
          yield { type: "ask", text: "Which length unit?" };
          return;
        }
        // A resumed runtime starts with an empty set of seen steering ids.
        await request.claimSteering!([]);
        await request.executeTool!("remember", { content: "Metres" }, "second");
        yield { type: "done", text: "Done" };
      });
    try {
      await executor.continueRun(run.id, "worker");
      expect(
        await prisma.run.findUniqueOrThrow({
          where: { id: run.id },
          select: { status: true, error: true },
        }),
      ).toEqual({ status: "waiting_input", error: null });
      const ask = await prisma.sessionEntry.findFirstOrThrow({
        where: { runId: run.id, type: "assistant.ask" },
      });
      if (via === "card") {
        await events.answerRunInput({
          spaceId: me.spaceId,
          threadId: thread.id,
          runId: run.id,
          messageId: ask.id,
          answeredByUserId: me.userId,
          answer: "Metres",
        });
      } else {
        await rpc(cookie, "threads/send", {
          botId: bot.id,
          text: "Metres",
          clientNonce: "reply-metres",
        });
      }
      const answer = await prisma.sessionEntry.findFirstOrThrow({
        where: { sessionId: thread.sessionId, type: "user.message", seq: { gt: ask.seq } },
      });
      if (via === "card") await executor.continueRun(run.id, "worker");
      // A composer send schedules its own continuation.
      await vi.waitFor(
        async () => {
          expect((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
            "completed",
          );
        },
        { timeout: 10000 },
      );
      const rows = await prisma.memory.findMany({
        where: { botId: bot.id },
        orderBy: { text: "asc" },
      });
      expect(latest).toBeTruthy();
      expect(rows).toMatchObject([
        { text: "Metres", sourceMessageId: answer.id, sourceThreadId: thread.id },
        { text: "Metric", sourceMessageId: null, sourceThreadId: null },
        { text: "Units", sourceMessageId: latest, sourceThreadId: thread.id },
      ]);
    } finally {
      runtime.mockRestore();
      describe.mockRestore();
    }
  });

  it("coalesces steering that races finalization into one durable continuation", async () => {
    const seeded = await seedRun("steering-race", "start the analysis", {
      status: "running",
      leaseOwner: "steering-worker",
      leaseFence: 3,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 3, status: "running" },
    });
    const events = createThreadEvents(handles.prisma);
    for (const text of ["Use the revised data.", "Keep it concise."]) {
      await events.sendUserMessage({
        spaceId: seeded.me.spaceId,
        threadId: seeded.thread.id,
        botId: seeded.bot.id,
        userId: seeded.me.userId,
        blocks: [{ kind: "text", text }],
        prompt: text,
        trigger: "follow_up",
      });
    }

    const finalized = await events.finalizeRun({
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      runId: seeded.run.id,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      leaseOwner: "steering-worker",
      leaseFence: 3,
      outcome: "completed",
      blocks: [{ kind: "text", text: "Initial answer" }],
    });

    if (!finalized) throw new Error("Expected the active run to finalize");
    const continuationRunId = finalized.continuationRunId;
    expect(continuationRunId).toEqual(expect.any(String));
    const [continuation, steering] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({
        where: { id: continuationRunId! },
        include: { task: true },
      }),
      handles.prisma.steeringMessage.findMany({
        where: { botId: seeded.bot.id },
        orderBy: { message: { seq: "asc" } },
      }),
    ]);
    expect(continuation).toMatchObject({ status: "queued", trigger: "follow_up" });
    expect(continuation.task.prompt).toBe("Respond to the user's steering context.");
    expect(steering).toHaveLength(2);
    expect(steering).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ runId: continuationRunId, claimedAt: null }),
        expect.objectContaining({ runId: continuationRunId, claimedAt: null }),
      ]),
    );
    const userMessages = await handles.prisma.sessionEntry.findMany({
      where: { sessionId: seeded.thread.sessionId, type: "user.message" },
      orderBy: { seq: "asc" },
    });
    expect(userMessages).toHaveLength(2);
    expect(userMessages[0]!.seq).toBeLessThan(userMessages[1]!.seq);
  });

  it.each([
    { claim: false, fresh: false, outcome: "failed" as const },
    { claim: true, fresh: false, outcome: "failed" as const },
    { claim: false, fresh: true, outcome: "failed" as const },
    { claim: true, fresh: true, outcome: "failed" as const },
    { claim: true, fresh: false, outcome: "completed" as const },
    { claim: false, fresh: false, outcome: "completed" as const },
    { claim: false, fresh: true, outcome: "completed" as const },
  ])("bounds steering recovery ($claim, $fresh, $outcome)", async ({ claim, fresh, outcome }) => {
    const seeded = await seedRun(`steering-${claim}-${fresh}-${outcome}`, "start the analysis", {
      status: "running",
      leaseOwner: "failure-worker",
      leaseFence: 4,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 4, status: "running" },
    });
    const events = createThreadEvents(handles.prisma);
    await events.sendUserMessage({
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      userId: seeded.me.userId,
      blocks: [{ kind: "text", text: "Recover this context." }],
      prompt: "Recover this context.",
      trigger: "follow_up",
    });
    await expect(
      events.claimSteering({
        threadId: seeded.thread.id,
        botId: seeded.bot.id,
        runId: seeded.run.id,
        leaseOwner: "failure-worker",
        leaseFence: 4,
        seenIds: [],
      }),
    ).resolves.toHaveLength(1);

    const finalized = await events.finalizeRun({
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      runId: seeded.run.id,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      leaseOwner: "failure-worker",
      leaseFence: 4,
      outcome: "failed",
      error: "provider failed",
    });
    if (!finalized) throw new Error("Expected the failed run to finalize");
    const continuationRunId = finalized.continuationRunId;
    expect(continuationRunId).toEqual(expect.any(String));
    await expect(
      handles.prisma.run.findUniqueOrThrow({
        where: { id: continuationRunId! },
        include: { task: true },
      }),
    ).resolves.toMatchObject({
      status: "queued",
      trigger: "follow_up",
      task: { prompt: "Respond to the user's steering context." },
    });
    await expect(
      handles.prisma.steeringMessage.findFirstOrThrow({ where: { botId: seeded.bot.id } }),
    ).resolves.toMatchObject({ runId: continuationRunId, claimedAt: null });

    const lease = { leaseOwner: "failure-worker", leaseFence: 1 };
    async function startContinuation(runId: string) {
      const run = await handles.prisma.run.update({
        where: { id: runId },
        data: { status: "running", ...lease },
      });
      const attempt = await handles.prisma.attempt.create({
        data: { runId, fence: lease.leaseFence, status: "running" },
      });
      return {
        spaceId: run.spaceId,
        botId: run.botId,
        threadId: run.threadId,
        taskId: run.taskId,
        runId,
        attemptId: attempt.id,
        ...lease,
      };
    }

    const continuation = await startContinuation(continuationRunId!);
    if (claim) {
      await expect(events.claimSteering({ ...continuation, seenIds: [] })).resolves.toHaveLength(1);
    }
    // A failure before claimSteering (such as missing model configuration) must also stop.
    const freshMessage = fresh
      ? await events.sendUserMessage({
          spaceId: seeded.me.spaceId,
          threadId: seeded.thread.id,
          botId: seeded.bot.id,
          userId: seeded.me.userId,
          blocks: [{ kind: "text", text: "Try this new instruction." }],
          prompt: "Try this new instruction.",
          trigger: "follow_up",
        })
      : null;
    const recovered = await events.finalizeRun({
      ...continuation,
      ...(outcome === "completed"
        ? { outcome, blocks: [] }
        : { outcome, error: "provider failed" }),
    });
    if (!recovered) throw new Error("Expected the continuation to finalize");
    if (freshMessage) {
      expect(recovered.continuationRunId).toEqual(expect.any(String));
      const next = await startContinuation(recovered.continuationRunId!);
      await expect(events.claimSteering({ ...next, seenIds: [] })).resolves.toEqual([
        expect.objectContaining({ messageId: freshMessage.messageId }),
      ]);
      await expect(
        events.finalizeRun({ ...next, outcome: "failed", error: "provider failed" }),
      ).resolves.toEqual({ continuationRunId: null });
    } else {
      expect(recovered.continuationRunId).toBeNull();
    }
    expect(await handles.prisma.run.count({ where: { botId: seeded.bot.id } })).toBe(fresh ? 3 : 2);
    expect(
      await handles.prisma.run.count({ where: { botId: seeded.bot.id, status: "queued" } }),
    ).toBe(0);
    // Settled steering cannot be reclaimed by unrelated future runs; chat history is retained.
    expect(
      await handles.prisma.steeringMessage.count({ where: { botId: seeded.bot.id, runId: null } }),
    ).toBe(0);
    expect(
      await handles.prisma.sessionEntry.count({
        where: { sessionId: seeded.thread.sessionId, type: "user.message" },
      }),
    ).toBe(fresh ? 2 : 1);
    if (outcome === "completed" && !fresh) {
      expect(await handles.prisma.steeringMessage.count({ where: { botId: seeded.bot.id } })).toBe(
        0,
      );
    }
  });

  it("discards pending steering when the user stops active work", async () => {
    const seeded = await seedRun("steering-stop", "keep working", {
      status: "running",
      leaseOwner: "stop-worker",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });
    await rpc(seeded.cookie, "threads/send", {
      botId: seeded.bot.id,
      text: "Context that should stop with the run.",
      clientNonce: `stop-steering-${stamp}`,
    });

    await rpc(seeded.cookie, "threads/stop", { botId: seeded.bot.id });

    await expect(
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
    ).resolves.toMatchObject({ status: "cancelled" });
    expect(await handles.prisma.steeringMessage.count({ where: { botId: seeded.bot.id } })).toBe(0);
    expect(await handles.prisma.run.count({ where: { threadId: seeded.thread.id } })).toBe(1);
  });

  it("turns a regular bot-thread send during active work into steering", async () => {
    const seeded = await seedRun("bot-steering-send", "keep working", {
      status: "running",
      leaseOwner: "busy-worker",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });

    const steeringInput = {
      botId: seeded.bot.id,
      text: "Use this additional context.",
      clientNonce: `bot-steering-${stamp}`,
    };
    await rpc(seeded.cookie, "threads/send", steeringInput);
    await rpc(seeded.cookie, "threads/send", steeringInput);

    expect(await handles.prisma.run.count({ where: { threadId: seeded.thread.id } })).toBe(1);
    expect(
      await handles.prisma.sessionEntry.count({
        where: {
          sessionId: seeded.thread.sessionId,
          payload: { path: ["clientNonce"], equals: steeringInput.clientNonce },
        },
      }),
    ).toBe(1);
    await expect(
      handles.prisma.steeringMessage.findFirstOrThrow({
        where: { botId: seeded.bot.id, message: { sessionId: seeded.thread.sessionId } },
      }),
    ).resolves.toMatchObject({ runId: seeded.run.id, claimedAt: null });
  });

  it("turns a send during waiting takeover into steering", async () => {
    const seeded = await seedRun("bot-steering-takeover", "keep working", {
      status: "waiting_takeover",
    });

    const steeringInput = {
      botId: seeded.bot.id,
      text: "Skip that and tell me what you were going to check.",
      clientNonce: `bot-steering-takeover-${stamp}`,
    };
    await rpc(seeded.cookie, "threads/send", steeringInput);
    await rpc(seeded.cookie, "threads/send", steeringInput);

    expect(await handles.prisma.run.count({ where: { threadId: seeded.thread.id } })).toBe(1);
    expect(
      await handles.prisma.sessionEntry.count({
        where: {
          sessionId: seeded.thread.sessionId,
          payload: { path: ["clientNonce"], equals: steeringInput.clientNonce },
        },
      }),
    ).toBe(1);
    await expect(
      handles.prisma.steeringMessage.findFirstOrThrow({
        where: { botId: seeded.bot.id, message: { sessionId: seeded.thread.sessionId } },
      }),
    ).resolves.toMatchObject({ runId: seeded.run.id });
  });

  it("applies the same no-parallel-run rule to the targeted group member", async () => {
    const cookie = await signup(
      `executor-group-steering-${stamp}@tangow.test`,
      "Executor group steering",
    );
    const me = await rpc<{ userId: string; spaceId: string }>(cookie, "me");
    const botA = await rpc<{ id: string }>(cookie, "bots/create", {
      name: "Group lead",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const botB = await rpc<{ id: string }>(cookie, "bots/create", {
      name: "Group helper",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const group = await rpc<{ id: string }>(cookie, "groups/create", {
      name: "Steering group",
      botIds: [botA.id, botB.id],
    });
    const thread = await handles.prisma.thread.findUniqueOrThrow({ where: { groupId: group.id } });
    const member = await handles.prisma.chatGroupMember.findFirstOrThrow({
      where: { groupId: group.id },
      orderBy: { createdAt: "asc" },
    });
    const task = await handles.prisma.task.create({
      data: {
        spaceId: me.spaceId,
        botId: member.botId,
        threadId: thread.id,
        userId: me.userId,
        prompt: "keep working",
        status: "queued",
      },
    });
    const activeRun = await handles.prisma.run.create({
      data: {
        spaceId: me.spaceId,
        botId: member.botId,
        threadId: thread.id,
        taskId: task.id,
        userId: me.userId,
        status: "running",
        trigger: "user",
        leaseOwner: "group-worker",
        leaseFence: 1,
        leaseExpiresAt: new Date(Date.now() + 60_000),
        startedAt: new Date(),
      },
    });

    await rpc(cookie, "threads/send", {
      groupId: group.id,
      text: "Use this group context.",
      mentions: [{ kind: "bot", id: member.botId }],
      clientNonce: `group-steering-${stamp}`,
    });

    expect(await handles.prisma.run.count({ where: { threadId: thread.id } })).toBe(1);
    await expect(
      handles.prisma.steeringMessage.findFirstOrThrow({
        where: { botId: member.botId, message: { sessionId: thread.sessionId } },
      }),
    ).resolves.toMatchObject({ runId: activeRun.id, claimedAt: null });

    const otherBotId = botA.id === member.botId ? botB.id : botA.id;
    const mixedInput = {
      groupId: group.id,
      text: "Use both agents.",
      mentions: [
        { kind: "bot", id: member.botId },
        { kind: "bot", id: otherBotId },
      ],
      clientNonce: `group-mixed-${stamp}`,
    };
    const first = await rpc<{ runIds: string[] }>(cookie, "threads/send", mixedInput);
    const replay = await rpc<{ runIds: string[] }>(cookie, "threads/send", mixedInput);
    expect(first.runIds).toHaveLength(2);
    expect(replay.runIds).toEqual(first.runIds);
    expect(await handles.prisma.run.count({ where: { threadId: thread.id } })).toBe(2);
  });

  it("leaves private steering for a private continuation and excludes it from group recovery", async () => {
    const seeded = await seedRun("channel-steering", "Group request", {
      status: "running",
      leaseOwner: "channel-worker",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    });
    const scope = { ...seeded.me, threadId: seeded.thread.id, botId: seeded.bot.id };
    const events = createThreadEvents(handles.prisma);
    await createThreadMessage(handles.prisma, {
      threadId: seeded.thread.id,
      role: "user",
      blocks: [{ kind: "text", text: "Older private detail" }],
    });
    const channel = {
      kind: "channel_message" as const,
      provider: "fake",
      channelId: "fake-group",
      fromAddress: "sender",
      fromLabel: "Sender",
      text: "Group request",
      hop: 0,
    };
    const source = await createThreadMessage(handles.prisma, {
      threadId: seeded.thread.id,
      role: "user",
      blocks: [channel],
    });
    await handles.prisma.run.update({
      where: { id: seeded.run.id },
      data: { trigger: "messaging", sourceMessageId: source.id },
    });
    await createThreadMessage(handles.prisma, {
      threadId: seeded.thread.id,
      role: "user",
      blocks: [{ ...channel, channelId: "other-group", text: "Other group detail" }],
    });
    const privateDm = await events.sendUserMessage({
      ...scope,
      trigger: "messaging",
      blocks: [{ kind: "text", text: "Private DM detail" }],
      prompt: "Private DM detail",
    });
    const privateSend = await rpc<{ runId: string }>(seeded.cookie, "threads/send", {
      botId: seeded.bot.id,
      text: "New private detail",
      clientNonce: `private-channel-${stamp}`,
    });
    expect(privateSend.runId).toBe(seeded.run.id);
    const privateMessage = await handles.prisma.sessionEntry.findFirstOrThrow({
      where: {
        sessionId: seeded.thread.sessionId,
        payload: { path: ["clientNonce"], equals: `private-channel-${stamp}` },
      },
    });
    const publicSend = await events.sendUserMessage({
      ...scope,
      trigger: "messaging",
      blocks: [{ ...channel, text: "Group follow-up" }],
      prompt: "Group follow-up",
    });
    const fence = { ...scope, runId: seeded.run.id, leaseOwner: "channel-worker", leaseFence: 1 };
    const claimed = await events.claimSteering({ ...fence, seenIds: [] });
    expect(claimed.map((item) => item.messageId)).toEqual([publicSend.messageId]);
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 1, status: "running" },
    });
    const result = await events.finalizeRun({
      ...fence,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      outcome: "completed",
      blocks: [{ kind: "text", text: "Public reply" }],
    });
    if (result === false || !result.continuationRunId)
      throw new Error("Missing private continuation");
    const continuation = await handles.prisma.run.findUniqueOrThrow({
      where: { id: result.continuationRunId },
    });
    expect(continuation).toMatchObject({
      trigger: "follow_up",
      sourceMessageId: privateMessage.id,
    });
    const steering = await handles.prisma.steeringMessage.findUniqueOrThrow({
      where: { messageId_botId: { messageId: privateMessage.id, botId: seeded.bot.id } },
    });
    expect(steering).toMatchObject({ runId: continuation.id, claimedAt: null });
    expect(
      await handles.prisma.steeringMessage.findUniqueOrThrow({
        where: { messageId_botId: { messageId: privateDm.messageId, botId: seeded.bot.id } },
      }),
    ).toMatchObject({ runId: continuation.id, claimedAt: null });
  });

  it("recovers a computer a crashed worker left booting", async () => {
    const seeded = await seedRun("stale-boot", "write a file that says recovered");
    const bot = await handles.prisma.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } });
    const computerId = bot.computerId!;
    expect(computerId).toBeTruthy();

    // A worker killed between the boot claim and its own failure handler: the row keeps
    // "booting" and its execution lease is gone. Age the claim stamp past the execution-lease
    // TTL so reclaim treats it as abandoned, not a live mid-provision claim.
    await handles.prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await handles.prisma.computer.update({
      where: { id: computerId },
      data: {
        state: "booting",
        providerRef: "",
        // Matches BOOT_CLAIM_STALE_MS (execution-lease TTL) plus a small cushion.
        updatedAt: new Date(Date.now() - (5 * 60_000 + 1_000)),
      },
    });

    await handles.executor.continueRun(seeded.run.id, "worker-stale-boot");

    const computer = await handles.prisma.computer.findUniqueOrThrow({
      where: { id: computerId },
    });
    expect(computer.state).toBe("running");
    const run = await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } });
    expect(run.status).toBe("completed");
  });

  it("leaves a booting computer alone while its worker still holds the lease", async () => {
    const seeded = await seedRun("live-boot", "write a file that says waited");
    const bot = await handles.prisma.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } });
    const computerId = bot.computerId!;

    await handles.prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await handles.prisma.computerExecutionLease.create({
      data: {
        computerId,
        botId: "another-bot",
        runId: "run-still-booting",
        fence: 1,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    });
    // Age past BOOT_CLAIM_STALE_MS so reclaim reaches the live foreign-lease check
    // instead of refusing on a fresh mid-provision stamp.
    await handles.prisma.computer.update({
      where: { id: computerId },
      data: {
        state: "booting",
        providerRef: "",
        updatedAt: new Date(Date.now() - (5 * 60_000 + 1_000)),
      },
    });

    try {
      await handles.executor.continueRun(seeded.run.id, "worker-live-boot");

      const computer = await handles.prisma.computer.findUniqueOrThrow({
        where: { id: computerId },
      });
      expect(computer.state).toBe("booting");
      const run = await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } });
      expect(run.status).not.toBe("completed");
    } finally {
      // Shared Postgres journeys reuse one database. Leave this run terminal and the computer
      // unblocked so later suites' reconcilers do not keep retrying a wedged boot forever.
      await handles.prisma.computerExecutionLease.deleteMany({ where: { computerId } });
      await handles.prisma.computer.update({
        where: { id: computerId },
        data: { state: "error", providerRef: "" },
      });
      await handles.prisma.run.updateMany({
        where: { id: seeded.run.id, status: { notIn: ["completed", "failed", "cancelled"] } },
        data: {
          status: "failed",
          error: "test cleanup after live-boot lease check",
          leaseOwner: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
    }
  });

  async function seedRun(
    label: string,
    prompt: string,
    runState: {
      status?: string;
      leaseOwner?: string;
      leaseFence?: number;
      leaseExpiresAt?: Date;
      startedAt?: Date;
      completedAt?: Date;
    } = {},
  ) {
    const cookie = await signup(`executor-${label}-${stamp}@tangow.test`, `Executor ${label}`);
    const me = await rpc<{ userId: string; spaceId: string }>(cookie, "me");
    const bot = await rpc<{ id: string }>(cookie, "bots/create", {
      name: `Executor ${label}`,
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const thread = await handles.prisma.thread.findUniqueOrThrow({ where: { botId: bot.id } });
    const task = await handles.prisma.task.create({
      data: {
        spaceId: me.spaceId,
        botId: bot.id,
        threadId: thread.id,
        userId: me.userId,
        prompt,
        status: "queued",
      },
    });
    const run = await handles.prisma.run.create({
      data: {
        spaceId: me.spaceId,
        botId: bot.id,
        threadId: thread.id,
        taskId: task.id,
        userId: me.userId,
        status: runState.status ?? "queued",
        trigger: "user",
        leaseOwner: runState.leaseOwner,
        leaseFence: runState.leaseFence,
        leaseExpiresAt: runState.leaseExpiresAt,
        startedAt: runState.startedAt,
        completedAt: runState.completedAt,
      },
    });
    return { cookie, me, bot, thread, task, run };
  }

  async function signup(email: string, name: string) {
    const response = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({ email, password: "password12", name }),
    });
    expect(response.status).toBeLessThan(400);
    const raw = response.headers.get("set-cookie") ?? "";
    const match = raw.match(/better-auth\.session_token=([^;]+)/);
    expect(match?.[1]).toBeTruthy();
    return `better-auth.session_token=${match![1]}`;
  }

  async function rpc<T>(cookie: string, procedure: string, body: unknown = {}): Promise<T> {
    const response = await handles.app.request(`/rpc/${procedure}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://127.0.0.1:5173",
        cookie,
      },
      body: JSON.stringify({ json: body }),
    });
    const payload = (await response.json()) as { json?: T; error?: { message?: string } };
    if (!response.ok || payload.error) {
      throw new Error(payload.error?.message ?? `${procedure} failed (${response.status})`);
    }
    return payload.json as T;
  }
});
