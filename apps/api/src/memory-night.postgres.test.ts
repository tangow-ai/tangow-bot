import type { AgentRunRequest, AgentRuntime } from "@tangow/adapter-kit";
import {
  EncryptedSecretStore,
  harnessRegistry,
  memoryNight,
  ScriptedAgentRuntime,
  scheduleMemoryNights,
  setDreamOn,
} from "@tangow/adapters";
import { activeMemory, createDb, createThreadMessage, sendUserMessage } from "@tangow/db";
import { MarkdownMemoryStore, restoreMemory, writeNightMemory } from "@tangow/memory";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import {
  loadAgentMemoryContext,
  similarMemories,
} from "../../../packages/adapters/src/memory-context.js";
import { searchMemory } from "../../../packages/adapters/src/memory-search.js";
import { accountMemories, deleteMemory, exportMemories, listMemories } from "./memories.js";

const { prisma, pool } = createDb(process.env.DATABASE_URL!);
const organizationId = "night-org";
const createdAt = new Date();
beforeAll(async () => {
  await prisma.organization.create({
    data: { id: organizationId, name: "Example", slug: organizationId, createdAt },
  });
});
afterAll(async () => {
  await prisma.organization.delete({ where: { id: organizationId } });
  await prisma.user.deleteMany({ where: { id: { startsWith: "night-test-" } } });
  await prisma.$disconnect();
  await pool.end();
});

async function fixture(label: string) {
  const userId = `night-test-${label}`;
  const actor = {
    userId,
    spaceId: userId,
    email: `${userId}@example.test`,
    isDeploymentOwner: false,
  };
  await prisma.user.create({
    data: { id: userId, email: actor.email, name: label, timezone: "Asia/Tokyo" },
  });
  await prisma.member.create({
    data: { id: userId, userId, organizationId, role: "member", createdAt },
  });
  async function addSpace(spaceId: string) {
    await prisma.space.create({ data: { id: spaceId, name: label, organizationId } });
    await prisma.spaceMember.create({
      data: { id: spaceId, spaceId, userId, organizationId, createdAt },
    });
  }
  await addSpace(actor.spaceId);
  async function addBot(suffix: string, spaceId = actor.spaceId) {
    const botId = userId + suffix;
    const target = { userId, spaceId, botId };
    await prisma.bot.create({
      data: { userId, spaceId, id: botId, name: "Studio", color: "blue" },
    });
    const { id: threadId, sessionId } = await prisma.thread.create({ data: target });
    const send = (text: string) =>
      createThreadMessage(prisma, { threadId, role: "user", blocks: [{ kind: "text", text }] });
    const cursor = async () =>
      (await prisma.thread.findUniqueOrThrow({ where: { id: threadId } })).dreamedSeq;
    return { target, threadId, sessionId, send, cursor, botId };
  }
  const main = await addBot("-a");
  const jobs = { enqueue: vi.fn(), cancel: vi.fn(), close: vi.fn() };
  const toggle = (on: boolean) => setDreamOn({ prisma, jobs }, userId, on);
  const runs: AgentRunRequest[] = [];
  const decisionProviders = { resolve: vi.fn(async () => null) };
  const runtime: AgentRuntime = new ScriptedAgentRuntime();
  async function night(
    step?: (request: AgentRunRequest) => Promise<void>,
    shutdownSignal?: AbortSignal,
  ) {
    runtime.run = async function* (request) {
      runs.push(request);
      await step?.(request);
      yield {
        type: "usage",
        provider: "fixture",
        model: "model",
        inputTokens: 10,
        outputTokens: 2,
      };
      yield { type: "done", text: "private result" };
    };
    await memoryNight(
      {
        prisma,
        secretStore: new EncryptedSecretStore("fixture"),
        runtime,
        shutdownSignal,
        decisionProviders,
      },
      userId,
    );
  }
  return {
    ...main,
    userId,
    actor,
    addBot,
    addSpace,
    jobs,
    toggle,
    night,
    runs,
    runtime,
    decisionProviders,
  };
}

it("does nothing by default, schedules at local 3am and starts without a real note", async () => {
  const f = await fixture("new");
  const second = await f.addBot("-b");
  await prisma.memoryDocument.create({
    data: { ...second.target, scope: "bot", path: "MEMORY.md", content: "# Studio" },
  });
  await f.send("First");
  await second.send("Second");
  await f.night();
  expect(f.runs).toHaveLength(0);
  expect(await f.cursor()).toBeNull();
  await f.toggle(true);
  expect(f.jobs.enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ name: "memory.night", payload: { userId: f.userId } }),
  );
  await scheduleMemoryNights({ prisma, jobs: f.jobs }, new Date("2026-04-04T03:30:00Z"));
  expect(f.jobs.enqueue).toHaveBeenLastCalledWith(
    expect.objectContaining({ availableAt: new Date("2026-04-04T18:00Z") }),
  );
  await f.night();
  await f.night();
  expect(
    f.runs.map((r) => JSON.parse(r.prompt).messages.map((m: { text: string }) => m.text)),
  ).toEqual([["First"], ["Second"]]);
  for (const r of f.runs) expect(JSON.parse(r.prompt)).not.toHaveProperty("oldNote");
  expect(await prisma.sessionEntry.count({ where: { sessionId: f.sessionId } })).toBe(1);
  expect(await prisma.usageRecord.findMany({ where: f.target })).toMatchObject([
    { category: "night", inputTokens: 10, outputTokens: 2, runId: null },
  ]);
});

it("drains a fixed conversation in batches without steering a live send or seeing the future", async () => {
  const f = await fixture("batch");
  await f.toggle(true);
  const first = await f.send("Use red");
  for (let i = 1; i < 119; i++) await f.send(`Next ${i}`);
  const last = await f.send("Future");
  await prisma.memory.create({
    data: { ...f.target, id: "batch", text: "No blue", hiddenAt: new Date() },
  });
  await prisma.memoryDocument.create({
    data: { ...f.target, scope: "bot", path: "MEMORY.md", content: "Use green\nDraft" },
  });
  const outcomes: unknown[] = [];
  await f.night(async (r) => {
    if (f.runs.length !== 1) return;
    const live = await sendUserMessage(prisma, {
      ...f.target,
      threadId: f.threadId,
      trigger: "user",
      prompt: "Hello",
      blocks: [{ kind: "text", text: "Hello" }],
    });
    outcomes.push(
      live.runId,
      await r.executeTool!(
        "remember",
        { about: "bot", content: "Use green", fromNote: "Use green" },
        "1",
      ),
      await r.executeTool!("memory_read", { id: last.id }, "2"),
      await r.executeTool!("memory_grep", { pattern: "Future|Hello", in: "conversations" }, "3"),
      await r.executeTool!("remember", { about: "bot", content: "Future", because: last.id }, "4"),
      await r.executeTool!("shell", {}, "5"),
    );
  });
  expect(outcomes).toMatchObject([
    expect.any(String),
    { created: true },
    { error: expect.any(String) },
    { lines: [] },
    { error: expect.any(String) },
    { error: expect.any(String) },
  ]);
  expect(await prisma.run.findMany({ where: f.target })).toMatchObject([
    { status: "queued", id: outcomes[0] },
  ]);
  expect(await prisma.steeringMessage.count({ where: { botId: f.botId } })).toBe(0);
  const batches = f.runs.map((r) => JSON.parse(r.prompt));
  expect(batches.map((b) => b.messages.length)).toEqual([50, 50, 20]);
  expect(batches[0].messages[0].id).toBe(first.id);
  expect(batches[1]).toMatchObject({
    memories: [{ text: "Use green" }],
    oldNote: "Draft",
    alreadyRead: [
      { text: "Next 46" },
      { text: "Next 47" },
      { text: "Next 48" },
      { text: "Next 49" },
    ],
  });
  expect(batches[2].messages.at(-1).id).toBe(last.id);
  for (const batch of batches) expect(batch.deleted).toEqual(["No blue"]);
  expect(await f.cursor()).toBe(119);
  expect(await prisma.memory.findUnique({ where: { id: "batch" } })).toBeNull();
  await f.night();
  expect(JSON.parse(f.runs.at(-1)!.prompt).messages).toMatchObject([{ text: "Hello" }]);
});

it("resumes at the second size-limited batch after failure and lets the next bot run", async () => {
  const f = await fixture("size");
  const other = await f.addBot("-b");
  await f.toggle(true);
  await other.send("Keep going");
  await f.send("a".repeat(60000));
  const second = await f.send("b".repeat(40001));
  await f.send("c".repeat(110000));
  const save = { about: "bot", content: "Use red", because: second.id };
  const writes: unknown[] = [];
  await f.night(async (r) => {
    if (r.botId !== f.botId || f.runs.length !== 2) return;
    writes.push(await r.executeTool!("remember", save, "save"));
    throw new Error("interrupted");
  });
  expect(await f.cursor()).toBe(0);
  expect(await other.cursor()).toBe(0);
  await expect(
    f.runs[1]!.executeTool!("remember", { ...save, content: "Late" }, "late"),
  ).rejects.toThrow();
  await f.night(async (r) => {
    if (JSON.parse(r.prompt).messages[0].id === second.id)
      writes.push(await r.executeTool!("remember", save, "retry"));
  });
  expect(writes).toMatchObject([{ created: true }, { created: false }]);
  expect(await prisma.memory.count({ where: { ...f.target, ...activeMemory } })).toBe(1);
  const batches = f.runs
    .filter((r) => r.botId === f.botId)
    .map((r) => JSON.parse(r.prompt).messages);
  expect(batches.map((batch) => batch.map((m: { text: string }) => m.text.length))).toEqual([
    [60000],
    [40001],
    [40001],
    [100000],
  ]);
  expect(await f.cursor()).toBe(2);
});

it("stops before the next batch and bot when switched off mid-night", async () => {
  const f = await fixture("stop");
  const other = await f.addBot("-b");
  await f.send("a".repeat(100000));
  await f.send("One");
  await other.send("Two");
  await f.toggle(true);
  await f.night(() => f.toggle(false));
  expect(f.runs).toHaveLength(1);
  expect(await other.cursor()).toBeNull();
});

it("moves on when a runtime ignores its deadline", async () => {
  const f = await fixture("timeout");
  const other = await f.addBot("-b");
  await f.send("One");
  await other.send("Two");
  await f.toggle(true);
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  onTestFinished(() => timeout.mockRestore());
  await f.night(async (r) => {
    if (r.botId !== f.botId) return;
    deadline.abort();
    await new Promise(() => {});
  });
  expect(await f.cursor()).toBeNull();
  expect(await other.cursor()).toBe(0);
}, 5000);

it("reads main-session questions, replies and run facts as context, never as the person's proof", async () => {
  const f = await fixture("context");
  await f.toggle(true);
  const { botId, sessionId, threadId } = f;
  const recap = {
    recap: {
      state: "available",
      facts: {
        version: 1,
        results: ["Printed"],
        decisions: ["Used blue"],
        limits: ["No proof"],
        references: [],
      },
    },
  };
  const reply = (entryId: string, text: string, quote?: string) => ({
    source: "app",
    replyTo: { entryId, quote },
    blocks: [{ kind: "text", text }],
  });
  const task = await prisma.task.create({
    data: { ...f.target, threadId, prompt: "", status: "completed" },
  });
  const peer = await prisma.run.create({
    data: {
      ...f.target,
      threadId,
      taskId: task.id,
      status: "completed",
      trigger: "bot_message",
    },
  });
  await prisma.conversationSession.create({
    data: {
      id: "child",
      parentSessionId: sessionId,
      spaceId: f.actor.spaceId,
      kind: "routine",
    },
  });
  const options = [
    { id: "a", letter: "A", label: "Red" },
    { id: "b", letter: "B", label: "Blue" },
  ];
  await prisma.sessionEntry.createMany({
    data: [
      {
        id: "ask",
        type: "assistant.ask",
        payload: {
          block: {
            kind: "ask",
            text: "Stock?",
            questions: [{ id: "stock", question: "Paper?", options }],
          },
        },
      },
      { id: "answer", type: "user.message", payload: { ...reply("ask", "Blue"), source: "card" } },
      {
        id: "choice",
        type: "assistant.choice",
        payload: { block: { kind: "choice", question: "Ink?", options } },
      },
      {
        id: "outside",
        type: "bot.text",
        payload: { blocks: [{ kind: "choice", question: "Cover?", options }] },
      },
      { id: "pick", type: "user.message", payload: reply("choice", "B") },
      { id: "facts", type: "run.recap", payload: recap },
      { id: "result", type: "routine.finished", payload: { result: "Proof is ready" } },
      { id: "selection", type: "user.message", payload: reply("result", "Check it", "Proof") },
      { id: "reaction", type: "user.message", payload: reply("result", "👍") },
      { id: "rewound", type: "routine.finished", payload: { result: "Removed" } },
      { id: "rewind", type: "rewind", parentId: "reaction", payload: {} },
      {
        id: "missing",
        type: "run.recap",
        payload: { recap: { state: "missing", reason: "absent" } },
      },
      { id: "empty", type: "routine.finished", payload: {} },
      { id: "foreign-recap", type: "run.recap", botId: "other", payload: recap },
      { id: "peer", type: "run.recap", runId: peer.id, payload: recap },
      { id: "child-entry", type: "run.recap", sessionId: "child", payload: recap },
      { id: "reasoning", type: "assistant.reasoning", payload: { text: "omit" } },
      { id: "tool", type: "tool.result", payload: { text: "omit" } },
    ].map((entry, seq) => ({ sessionId, botId, seq, ...entry })),
  });
  const results: unknown[] = [];
  await f.night(async (r) => {
    for (const because of ["ask", "choice", "facts", "result", "answer"])
      results.push(
        await r.executeTool!("remember", { about: "bot", content: "Blue paper", because }, because),
      );
  });
  expect(JSON.parse(f.runs[0]!.prompt).messages).toMatchObject([
    { author: "bot", text: expect.stringMatching(/Paper.*Red.*Blue/) },
    { author: "person", text: "Blue", replyTo: "ask" },
    { author: "bot", text: expect.stringMatching(/Ink.*A.*Red.*B.*Blue/s) },
    { author: "bot", text: expect.stringMatching(/Cover.*Red.*Blue/s) },
    { author: "person", text: "B", replyTo: "choice" },
    { author: "bot", text: expect.stringMatching(/Printed.*Used blue.*No proof/s) },
    { author: "bot", text: "Proof is ready" },
    { author: "person", text: "Check it", replyTo: "result", quote: "Proof" },
    { author: "person", text: "👍", replyTo: "result" },
  ]);
  expect(results).toMatchObject([
    ...Array(4).fill({ error: expect.any(String) }),
    { created: true },
  ]);
});

it("checks authors and audience, serializes competing edits and inherits only the winning evidence", async () => {
  const f = await fixture("edit");
  await f.toggle(true);
  const peer = await fixture("peer");
  const other = await f.addBot("-b");
  await f.addSpace("other-space");
  const away = await f.addBot("-c", "other-space");
  const first = await f.send("Monday");
  const second = await f.send("Tuesday");
  const stamp = new Date("2025-01-01");
  await prisma.sessionEntry.update({ where: { id: first.id }, data: { createdAt: stamp } });
  await prisma.sessionEntry.create({
    data: {
      id: "claim",
      sessionId: f.sessionId,
      type: "bot.text",
      seq: 2,
      payload: { blocks: [{ kind: "text", text: "Wednesday" }] },
    },
  });
  const scope = { ...f.target, threadId: f.threadId, through: 2 };
  const write = (edit: Parameters<typeof writeNightMemory>[2]) =>
    writeNightMemory(prisma, scope, edit);
  for (const because of [
    "missing",
    "claim",
    (await peer.send("private")).id,
    (await other.send("other")).id,
    (await away.send("away")).id,
  ])
    expect(await write({ content: "Bad", because })).toHaveProperty("error");
  const duplicates = await Promise.all(
    [1, 2].map(() => write({ content: "Monday", because: first.id })),
  );
  expect(duplicates.map((d) => "created" in d && d.created).sort()).toEqual([false, true]);
  const [original] = await prisma.memory.findMany({ where: f.target });
  expect(original!.createdAt).toEqual(stamp);
  const edits = await Promise.all(
    ["Tuesday", "Tue"].map((content) =>
      write({ content, replaces: [original!.id], because: second.id }),
    ),
  );
  const current = await prisma.memory.findFirstOrThrow({ where: { ...f.target, ...activeMemory } });
  expect(edits).toContainEqual(
    expect.objectContaining({ current: { id: current.id, text: current.text } }),
  );
  expect(current.sourceMessageId).toBe(second.id);
  const foreign = await prisma.memory.create({
    data: { ...other.target, id: "foreign", text: "Other" },
  });
  expect(await write({ id: foreign.id, because: first.id })).toHaveProperty("error");
  const older = await prisma.memory.create({
    data: {
      ...f.target,
      id: "older",
      text: "Tuesday too",
      sourceMessageId: first.id,
      createdAt: stamp,
    },
  });
  await write({ content: older.text, replaces: [older.id, current.id] });
  expect(await prisma.memory.findMany({ where: { ...f.target, ...activeMemory } })).toMatchObject([
    { id: older.id, sourceMessageId: second.id, createdAt: current.createdAt },
  ]);
  expect(await write({ id: older.id, expired: "yesterday" })).toHaveProperty("error");
  expect(await write({ id: older.id, because: second.id })).toMatchObject({ ended: older.id });
});

it("retries a note-only migration after a concurrent revision without taking the draft", async () => {
  const f = await fixture("note");
  await f.toggle(true);
  const store = new MarkdownMemoryStore(prisma);
  const context = {
    ...f.actor,
    operationId: "edit",
    traceId: "test",
    signal: new AbortController().signal,
  };
  const location = { scope: "bot" as const, botId: f.botId, path: "MEMORY.md" };
  const heading = "## Learned 2025-03-08";
  const line = "- Print in blue. I live in Elmvale.";
  const note = await store.commit(
    { ...location, content: [heading, line, "# Draft", "Unfinished"].join("\n") },
    context,
  );
  const take = {
    about: "bot",
    content: ["Print in blue", "Lives in Elmvale"],
    fromNote: [heading, line],
  };
  await f.night(async (r) => {
    await store.commit(
      { ...location, content: "More", mode: "append", expectedRevision: note.revision },
      context,
    );
    await r.executeTool!("remember", take, "1");
  });
  expect(await f.cursor()).toBeNull();
  expect(await prisma.memory.count({ where: f.target })).toBe(0);
  const refused: unknown[] = [];
  await f.night(async (r) => {
    for (const edit of [
      { ...take, content: ["Print in blue", "   "] },
      { ...take, content: [] },
    ])
      refused.push(await r.executeTool!("remember", edit, "invalid"));
    refused.push(await prisma.memory.count({ where: f.target }));
    await r.executeTool!("remember", take, "2");
  });
  expect(refused).toMatchObject([{ error: expect.any(String) }, { error: expect.any(String) }, 0]);
  const after = await prisma.memoryDocument.findUniqueOrThrow({ where: { id: note.id } });
  expect(after.content).toBe("# Draft\nUnfinished\nMore");
  expect(after.revision).toBe(note.revision + 2);
  expect(
    await prisma.memory.findMany({ where: f.target, orderBy: { text: "desc" } }),
  ).toMatchObject(
    take.content.map((text) => ({
      text,
      sourceMessageId: null,
      createdAt: new Date("2025-03-08"),
    })),
  );
  await f.night();
  expect(f.runs).toHaveLength(2);
});

it("dates transfers by the newest valid source day, ignoring dates inside prose", async () => {
  const f = await fixture("dates");
  const message = await f.send("Use the new lock");
  const lines = [
    "## Learned 2024-02-29",
    "- Pack flat",
    "- Old lock",
    "## Learned 2024-03-04",
    "- Pack flat for all deliveries",
    "- 2024-03-06 — Call ahead",
    "## Learned 2025-02-29",
    "- 2999-01-01 — Wrong date",
    "## Learned 2999-12-01",
    "- 2024-02-30 — Bad date",
    "## Other",
    "- Audit on 2025-08-03",
  ];
  const fallback = new Date("2024-01-01T12:34:56Z");
  await prisma.memoryDocument.create({
    data: {
      ...f.target,
      scope: "bot",
      path: "MEMORY.md",
      content: lines.join("\n"),
      createdAt: fallback,
    },
  });
  await f.toggle(true);
  const outcomes: unknown[] = [];
  await f.night(async (r) => {
    outcomes.push(
      await r.executeTool!(
        "remember",
        { about: "bot", content: ["One", "Two"], because: message.id },
        "bad",
      ),
    );
    await r.executeTool!("retire", { fromNote: "- Old lock", because: message.id }, "retire");
    for (const [content, fromNote] of [
      ["A", ["- Pack flat for all deliveries", "- Pack flat"]],
      ["B", "- 2024-03-06 — Call ahead"],
      ["C", "- 2999-01-01 — Wrong date"],
      ["D", "- 2024-02-30 — Bad date"],
      ["E", "- Audit on 2025-08-03"],
    ])
      await r.executeTool!("remember", { about: "bot", content, fromNote }, String(content));
  });
  expect(outcomes).toMatchObject([{ error: expect.any(String) }]);
  expect(await prisma.memory.findMany({ where: f.target, orderBy: { text: "asc" } })).toMatchObject(
    [
      { text: "A", createdAt: new Date("2024-03-04") },
      { text: "B", createdAt: new Date("2024-03-06") },
      { text: "C", createdAt: fallback },
      { text: "D", createdAt: fallback },
      { text: "E", createdAt: fallback },
      { text: "Old lock", endedAt: expect.any(Date), createdAt: new Date("2024-02-29") },
    ],
  );
});

it("hides whole histories and ended rows across reads, purges after success or on switch-off", async () => {
  const f = await fixture("hide");
  const other = await f.addBot("-b");
  const text = "blue ceramic";
  const store = new MarkdownMemoryStore(prisma);
  const context = {
    ...f.actor,
    operationId: "hide",
    traceId: "test",
    signal: new AbortController().signal,
  };
  await prisma.memory.create({ data: { ...f.target, id: "direct", text } });
  await deleteMemory(prisma, f.actor, "direct");
  expect(await prisma.memory.findUnique({ where: { id: "direct" } })).toBeNull();
  await f.toggle(true);
  await prisma.memory.createMany({
    data: [
      { ...f.target, id: "hidden", text },
      { ...f.target, id: "past", text: `${text} yesterday`, endedAt: new Date() },
      { ...f.target, id: "prior", text: `${text} prior`, replacedById: "hidden" },
      { userId: f.userId, id: "personal", text: "personal deletion" },
    ],
  });
  await deleteMemory(prisma, f.actor, "hidden");
  await deleteMemory(prisma, f.actor, "personal", true);
  expect((await accountMemories(prisma, f.actor)).flatMap((g) => g.records)).toEqual([]);
  expect(await listMemories(prisma, f.actor, f.botId)).toEqual([]);
  expect(await listMemories(prisma, f.actor, f.botId, true)).toMatchObject([{ id: "past" }]);
  for (const id of ["hidden", "prior"])
    await expect(restoreMemory(prisma, f.actor, id)).rejects.toThrow();
  expect(await exportMemories(prisma, f.actor)).toEqual([]);
  expect(
    await loadAgentMemoryContext(store, { id: f.botId, userId: f.userId }, context, {
      personal: true,
    }),
  ).toBeFalsy();
  const ids = ["prior", "past", "hidden"];
  expect(await similarMemories(prisma, ids, "other", text)).toEqual([]);
  const scope = { ...f.target, ownerId: f.userId, botIds: [f.botId], sharedBotIds: [] };
  expect(
    await searchMemory(prisma, scope, "memory_grep", { pattern: "ceramic", in: "all" }),
  ).toMatchObject({ lines: [] });
  for (const id of ids) {
    expect(await searchMemory(prisma, scope, "memory_read", { id })).toHaveProperty("error");
    await expect(
      store.save(
        {
          scope: "bot",
          botId: f.botId,
          text: "new",
          sourceMessageId: null,
          sourceThreadId: null,
          replaces: { id, botId: f.botId, personal: false, team: false, keepLevel: true },
        },
        context,
      ),
    ).rejects.toMatchObject({ current: undefined });
  }
  await f.send("One");
  await other.send("Two");
  const archived = await f.addBot("-old");
  await prisma.bot.update({ where: { id: archived.botId }, data: { archivedAt: new Date() } });
  await prisma.memory.createMany({
    data: [
      { ...archived.target, id: "archived", text, hiddenAt: new Date() },
      {
        ...f.target,
        id: "expired",
        text: "old deletion",
        hiddenAt: new Date(Date.now() - 31 * 86400000),
      },
    ],
  });
  await f.night(async () => {
    throw new Error("offline");
  });
  const hidden = async () =>
    (
      await prisma.memory.findMany({
        where: { userId: f.userId, hiddenAt: { not: null } },
        orderBy: { id: "asc" },
      })
    ).map((m) => m.id);
  expect(await hidden()).toEqual(["hidden", "personal"]);
  await f.night(async (r) => {
    if (r.botId === other.botId) throw new Error("offline");
    await prisma.memory.create({ data: { ...f.target, id: "during", text, hiddenAt: new Date() } });
  });
  expect(f.runs.slice(-2).map((r) => JSON.parse(r.prompt).deleted.sort())).toEqual([
    [text, "personal deletion"],
    ["personal deletion"],
  ]);
  expect(await hidden()).toEqual(["during", "personal"]);
  await f.night();
  expect(f.runs).toHaveLength(5);
  expect(JSON.parse(f.runs.at(-1)!.prompt).deleted).toEqual(["personal deletion"]);
  expect(await prisma.memory.findMany({ where: { userId: f.userId } })).toMatchObject([
    { id: "past" },
  ]);
  await prisma.memory.create({ data: { ...f.target, id: "off", text } });
  await deleteMemory(prisma, f.actor, "off");
  await f.toggle(false);
  expect(await prisma.memory.findUnique({ where: { id: "off" } })).toBeNull();
});

it("limits every harness to memory calls and skips inaccessible, archived and shared bots", async () => {
  const f = await fixture("tools");
  for (const id of ["codex", "claude-code"] as const) {
    const { models, transport } = harnessRegistry[id];
    if (models.kind !== "managed" || transport.kind !== "controller")
      throw new Error("Missing CLI");
    vi.spyOn(models, "access").mockResolvedValue({});
    vi.spyOn(transport, "create").mockReturnValue(f.runtime);
  }
  onTestFinished(() => vi.restoreAllMocks());

  await f.toggle(true);
  await f.send("First");
  const claude = await f.addBot("-b");
  const codex = await f.addBot("-c");
  const offline = await f.addBot("-0");
  await offline.send("Only use the selected connection");
  await prisma.bot.update({
    where: { id: offline.botId },
    data: { modelProvider: "openai-compatible", modelId: "unavailable" },
  });
  const archived = await f.addBot("-d");
  const shared = await f.addBot("-e");
  await f.addSpace("left");
  const left = await f.addBot("-f", "left");
  for (const bot of [claude, codex, archived, shared, left]) await bot.send("Example");
  await prisma.spaceMember.delete({ where: { id: "left" } });
  await prisma.bot.update({ where: { id: archived.botId }, data: { archivedAt: new Date() } });
  await prisma.bot.update({ where: { id: shared.botId }, data: { visibility: "space" } });
  await prisma.bot.update({
    where: { id: claude.botId },
    data: { modelProvider: "claude-code", modelId: "sonnet" },
  });
  await prisma.bot.update({
    where: { id: codex.botId },
    data: { modelProvider: "codex", modelId: "gpt-6-sol" },
  });
  const refused: unknown[] = [];
  await f.night(async (r) => {
    refused.push(await r.executeTool!("message_user", { text: "Hi" }, "call"));
  });
  expect(await offline.cursor()).toBeNull();
  expect(f.runs.map((r) => r.botId)).toEqual([f.botId, claude.botId, codex.botId]);
  for (const run of f.runs)
    expect(run.tools.map((t) => t.name).sort()).toEqual([
      "memory_grep",
      "memory_read",
      "remember",
      "retire",
    ]);
  expect(refused).toEqual(Array(3).fill({ error: "Unavailable" }));
});

it("reports partial failure, coalesces retries and leaves an interrupted review unfinished", async () => {
  const f = await fixture("retry");
  const other = await f.addBot("-b");
  await f.send("First");
  await other.send("Second");
  const status = () => prisma.user.findUniqueOrThrow({ where: { id: f.userId } });
  const running = { nightStartedAt: expect.any(Date), nightEndedAt: null, nightFailed: false };
  await f.toggle(true);
  expect(await status()).toMatchObject(running);
  await f.night(async (r) => {
    if (r.botId === f.botId) throw new Error("Offline");
  });
  expect(await other.cursor()).toBe(0);
  expect(await status()).toMatchObject({ nightEndedAt: expect.any(Date), nightFailed: true });
  await Promise.all([f.toggle(true), f.toggle(true)]);
  expect(f.jobs.enqueue).toHaveBeenCalledTimes(2);
  expect(await status()).toMatchObject(running);
  const shutdown = new AbortController();
  await expect(f.night(async () => shutdown.abort(), shutdown.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(await status()).toMatchObject(running);
  await f.night();
  expect(await f.cursor()).toBe(0);
  expect(await status()).toMatchObject({ nightEndedAt: expect.any(Date), nightFailed: false });
});

it("reviews automatic bots on Everyday without a decision connection and honors fixed models", async () => {
  const f = await fixture("auto");
  const { userId, spaceId } = f.actor;
  const secret = await new EncryptedSecretStore("fixture").put("fixture-key", {
    ...f.actor,
    traceId: "test",
    operationId: "test",
    signal: new AbortController().signal,
  });
  await prisma.secret.create({ data: { ...secret, kind: "model", userId } });
  const credential = await prisma.userModelCredential.create({
    data: { userId, provider: "anthropic", label: "Test", secretId: secret.id },
  });
  await prisma.spaceMember.update({ where: { id: spaceId }, data: { modelAuto: true } });
  await prisma.spaceModelCategory.create({
    data: { userId, spaceId, credentialId: credential.id, category: "everyday", modelId: "daily" },
  });
  const { transport } = harnessRegistry["claude-code"];
  if (transport.kind !== "controller") throw new Error("Missing CLI");
  vi.spyOn(transport, "create").mockReturnValue(f.runtime);
  onTestFinished(() => vi.restoreAllMocks());
  for (const modelId of ["auto", "opus"]) {
    const bot = await f.addBot(`-${modelId}`);
    await prisma.bot.update({
      where: { id: bot.botId },
      data: { modelProvider: "claude-code", modelId },
    });
    await bot.send("Review this");
  }
  await f.send("Review this");
  await f.toggle(true);
  await f.night();
  expect(f.runs.map((r) => r.model.id)).toEqual(["daily", "sonnet", "opus"]);
  expect(f.decisionProviders.resolve).not.toHaveBeenCalled();
});

it("keeps a local bot local and never falls back from an unavailable review model", async () => {
  const f = await fixture("model");
  const { userId, spaceId } = f.actor;
  const local = await f.addBot("-local");
  const key = await new EncryptedSecretStore("fixture").put(
    JSON.stringify({ kind: "openai_compatible", baseUrl: "http://127.0.0.1" }),
    { ...f.actor, traceId: "test", operationId: "test", signal: new AbortController().signal },
  );
  await prisma.secret.create({ data: { ...key, kind: "model", userId } });
  const provider = "openai-compatible";
  const credential = await prisma.userModelCredential.create({
    data: { userId, provider, label: "Local", secretId: key.id },
  });
  await prisma.spaceModelPreference.create({
    data: { userId, spaceId, credentialId: credential.id, modelId: "local" },
  });
  await prisma.bot.update({
    where: { id: local.botId },
    data: { modelProvider: provider, modelId: "local" },
  });
  const { models, transport } = harnessRegistry["claude-code"];
  if (models.kind !== "managed" || transport.kind !== "controller") throw new Error("Missing CLI");
  const access = vi.spyOn(models, "access").mockResolvedValue({});
  vi.spyOn(transport, "create").mockReturnValue(f.runtime);
  onTestFinished(() => vi.restoreAllMocks());
  await prisma.user.update({
    where: { id: userId },
    data: { nightModelProvider: "claude-code", nightModelId: "sonnet" },
  });
  await f.toggle(true);
  await f.send("First");
  await local.send("Private");
  await f.night();
  expect(f.runs.map((r) => r.model.id)).toEqual(["sonnet", "local"]);
  access.mockResolvedValue({ error: "Unavailable" });
  await f.send("Second");
  await f.night();
  expect(f.runs).toHaveLength(2);
  expect(await f.cursor()).toBe(0);
  expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).nightFailed).toBe(true);
});

it("only lets the bot owner recover retired note lines, preserving their date and empty source", async () => {
  const f = await fixture("retire");
  const peer = await fixture("visitor");
  const visitor = { ...peer.actor, spaceId: f.actor.spaceId };
  const text = "Draft due Friday";
  const lines = [`- ${text}`, "  * Print two copies", "+ - Keep this dash"];
  await prisma.memory.create({ data: { ...f.target, id: "original", text } });
  const note = await prisma.memoryDocument.create({
    data: {
      ...f.target,
      scope: "bot",
      path: "MEMORY.md",
      content: lines.join("\n"),
      createdAt: new Date("2025-01-01"),
    },
  });
  const message = await f.send("Cancel the draft");
  await f.toggle(true);
  await f.night(async (r) => {
    await Promise.all(
      lines.map((fromNote) =>
        r.executeTool!("retire", { fromNote, because: message.id }, fromNote),
      ),
    );
  });
  expect((await prisma.memoryDocument.findUniqueOrThrow({ where: { id: note.id } })).content).toBe(
    "",
  );
  const removed = await listMemories(prisma, f.actor, f.botId, true);
  expect(removed.map((row) => row.text).sort()).toEqual([
    "- Keep this dash",
    text,
    "Print two copies",
  ]);
  const { id } = removed.find((row) => row.text === text)!;
  const print = removed.find((row) => row.text === "Print two copies")!;
  expect(print).toMatchObject({ endedAt: expect.any(String), canDelete: false });
  await prisma.memory.create({
    data: { ...f.target, id: "visitor", userId: visitor.userId, text, endedAt: new Date() },
  });
  expect(await listMemories(prisma, visitor, f.botId, true)).toEqual([]);
  for (const foreignId of [id, "visitor"])
    await expect(restoreMemory(prisma, visitor, foreignId)).rejects.toThrow();
  await restoreMemory(prisma, f.actor, id);
  expect(await listMemories(prisma, f.actor, f.botId)).toMatchObject([{ id: "original", text }]);
  await restoreMemory(prisma, f.actor, print.id);
  expect(await listMemories(prisma, f.actor, f.botId)).toContainEqual(
    expect.objectContaining({
      id: print.id,
      text: print.text,
      createdAt: note.createdAt.toISOString(),
      source: null,
    }),
  );
});

it("restores alongside an identical saved or concurrent fact without duplicating it", async () => {
  const f = await fixture("duplicate");
  const because = (await f.send("Print in blue")).id;
  const scope = { ...f.target, threadId: f.threadId, through: 0 };
  for (const id of ["existing", "racing"]) {
    await prisma.memory.create({ data: { ...f.target, id, text: id, endedAt: new Date() } });
    const save = writeNightMemory(prisma, scope, { content: id, because });
    if (id === "existing") await save;
    const [saved] = await Promise.all([save, restoreMemory(prisma, f.actor, id)]);
    const rows = await prisma.memory.findMany({ where: { ...f.target, text: id } });
    expect(rows).toMatchObject([{ id: "id" in saved && saved.id, endedAt: null }]);
  }
});
