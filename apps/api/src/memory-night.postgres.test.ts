import type {
  AgentRunRequest,
  AgentRuntime,
  ConnectorProvider,
  ConnectorTool,
} from "@tangow/adapter-kit";
import { MemoryConflictError } from "@tangow/adapter-kit";
import {
  createMemoryStore,
  EncryptedSecretStore,
  harnessRegistry,
  memoryNight,
  recallForUser,
  ScriptedAgentRuntime,
  scheduleMemoryNights,
  setDreamOn,
} from "@tangow/adapters";
import {
  activeMemory,
  createBotMessageInTransaction,
  createDb,
  createThreadMessage,
  IsolationError,
  sendUserMessage,
  visibleObservations,
} from "@tangow/db";
import {
  dismissObservation,
  MarkdownMemoryStore,
  restoreMemory,
  writeInsight,
  writeNightMemory,
} from "@tangow/memory";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import {
  catalogEntries,
  lazyCatalogTools,
  resolveCatalogCall,
} from "../../../packages/adapters/src/lazy-tool-catalog.js";
import {
  journalContext,
  loadAgentMemoryContext,
  similarMemories,
} from "../../../packages/adapters/src/memory-context.js";
import { searchMemory } from "../../../packages/adapters/src/memory-search.js";
import { recallScope } from "../../../packages/adapters/src/recall-scope.js";
import {
  accountMemories,
  deleteGroupMemory,
  deleteMemory,
  exportMemories,
  listGroupMemories,
  listMemories,
  saveMemory,
} from "./memories.js";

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
  async function addBot(suffix: string, spaceId = actor.spaceId, name = "Studio") {
    const botId = userId + suffix;
    const target = { userId, spaceId, botId };
    await prisma.bot.create({
      data: { userId, spaceId, id: botId, name, color: "blue" },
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
    connector?: ConnectorProvider,
    now?: Date,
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
        connector,
        decisionProviders,
      },
      userId,
      now,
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

it("preserves spoken attribution and never takes the voice’s reply as proof", async () => {
  const f = await fixture("voice");
  await f.toggle(true);
  const message = await createThreadMessage(prisma, {
    threadId: f.threadId,
    role: "user",
    voice: true,
    blocks: [{ kind: "text", text: "I live in Lisbon" }],
  });
  const reply = await prisma.$transaction((tx) =>
    createBotMessageInTransaction(tx, {
      threadId: f.threadId,
      botId: f.botId,
      voice: true,
      blocks: [{ kind: "text", text: "You love trams" }],
    }),
  );
  const results: unknown[] = [];
  await f.night(async (r) => {
    results.push(
      await r.executeTool!(
        "memory_grep",
        { pattern: "Lisbon", in: "conversations", from: "person" },
        "1",
      ),
      await r.executeTool!("memory_read", { id: message.id }, "2"),
      await r.executeTool!(
        "remember",
        { about: "bot", content: "Lives in Lisbon", because: message.id },
        "3",
      ),
      await r.executeTool!(
        "remember",
        { about: "bot", content: "Loves trams", because: reply.id },
        "4",
      ),
    );
  });
  const { messages } = JSON.parse(f.runs[0]!.prompt);
  expect(messages).toMatchObject([
    { voice: true, author: "person", text: "I live in Lisbon" },
    { author: "voice", text: "You love trams" },
  ]);
  expect(messages[1]).not.toHaveProperty("voice");
  const source = {
    voice: true,
    author: "person (Studio)",
    excerpt: "I live in Lisbon",
  };
  expect(results).toMatchObject([
    { lines: [source] },
    { sources: [source] },
    { created: true },
    { error: expect.any(String) },
  ]);
});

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
      {
        id: "agent",
        type: "user.message",
        payload: {
          source: "channel",
          agent: { name: "Client" },
          blocks: [{ kind: "text", text: "Use red" }],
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
    for (const because of ["ask", "choice", "facts", "result", "agent", "answer"])
      results.push(
        await r.executeTool!("remember", { about: "bot", content: "Blue paper", because }, because),
      );
  });
  expect(JSON.parse(f.runs[0]!.prompt).messages).toMatchObject([
    { author: "bot", text: expect.stringMatching(/Paper.*Red.*Blue/) },
    { author: "external", text: "Use red" },
    { author: "person", text: "Blue", replyTo: "ask" },
    { author: "bot", text: expect.stringMatching(/Ink.*A.*Red.*B.*Blue/s) },
    { author: "bot", text: expect.stringMatching(/Cover.*Red.*Blue/s) },
    { author: "person", text: "B", replyTo: "choice" },
    { author: "bot", text: expect.stringMatching(/Printed.*Used blue.*No proof/s) },
    { author: "bot", text: "Proof is ready" },
    { author: "person", text: "Check it", replyTo: "result", quote: "Proof" },
    { author: "person", text: "👍", replyTo: "result" },
  ]);
  const scope = { ...f.target, ownerId: f.userId, botIds: [botId], sharedBotIds: [] };
  expect(
    await searchMemory(prisma, scope, "memory_grep", { in: "conversations", pattern: "Use red" }),
  ).toMatchObject({ lines: [{ id: "agent", author: expect.stringMatching(/^external /) }] });
  expect(results).toMatchObject([
    ...Array(5).fill({ error: expect.any(String) }),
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

async function sharedBotNight(label: string, existingOwner?: Awaited<ReturnType<typeof fixture>>) {
  const owner = existingOwner ?? (await fixture(label));
  const member = await fixture(`${label}-member`);
  const { spaceId, botId } = owner.target;
  const { userId } = member;
  await prisma.spaceMember.create({
    data: { id: label, spaceId, userId, organizationId, createdAt },
  });
  const thread = await prisma.thread.create({ data: { spaceId, userId, memberBotId: botId } });
  const send = (text: string) =>
    createThreadMessage(prisma, {
      threadId: thread.id,
      role: "user",
      blocks: [{ kind: "text", text }],
    });
  const share = (visibility: string) =>
    prisma.bot.update({ where: { id: botId }, data: { visibility } });
  return { owner, member, share, send, thread, target: { userId, botId, spaceId } };
}

it("refuses even a citation-free retirement once night access ends", async () => {
  const { owner, member, share, thread, target } = await sharedBotNight("retirement");
  const id = "expired";
  await prisma.memory.create({ data: { ...target, id, text: "Until May" } });
  const retire = () =>
    writeNightMemory(
      prisma,
      { ...target, threadId: thread.id, through: 0 },
      { id, expired: "Until May" },
    );
  await owner.toggle(true);
  await share("space");
  expect(await retire()).toHaveProperty("error");
  await member.toggle(true);
  await share("private");
  expect(await retire()).toHaveProperty("error");
  await share("space");
  const membership = await prisma.spaceMember.delete({ where: { id: "retirement" } });
  expect(await retire()).toHaveProperty("error");
  await prisma.spaceMember.create({ data: membership });
  expect(await retire()).toEqual({ ended: id });
});

it("stops a member's reads and writes on unshare and resumes from the last completed batch", async () => {
  const { member, share, send, thread, target } = await sharedBotNight("unshare");
  await member.toggle(true);
  await share("space");
  await send("First");
  await member.night();
  const next = await send("a".repeat(100000));
  const last = await send("Last");
  await prisma.memory.createMany({
    data: [
      { ...target, id: "paused", text: "Last", hiddenAt: new Date(), sourceMessageId: last.id },
      { ...target, id: "oldpause", text: "Old", hiddenAt: new Date(Date.now() - 31 * 86400000) },
    ],
  });
  const outcomes: unknown[] = [];
  await member.night(async (r) => {
    await share("private");
    outcomes.push(
      await r.executeTool!("memory_read", { id: next.id }, "read"),
      await r.executeTool!("remember", { about: "bot", content: "Late", because: next.id }, "save"),
    );
  });
  expect(outcomes).toEqual([
    expect.objectContaining({ error: expect.any(String) }),
    expect.objectContaining({ error: expect.any(String) }),
  ]);
  expect(member.runs).toHaveLength(2);
  expect((await prisma.thread.findUniqueOrThrow({ where: { id: thread.id } })).dreamedSeq).toBe(0);
  expect(await prisma.memory.findMany({ where: target })).toMatchObject([{ id: "paused" }]);
  await member.night();
  await share("space");
  await member.night();
  expect(JSON.parse(member.runs.at(-1)!.prompt).deleted).toEqual(["Last"]);
  expect(await prisma.memory.count({ where: target })).toBe(0);
  expect(member.runs.slice(2).map((r) => JSON.parse(r.prompt).messages[0].id)).toEqual([
    next.id,
    last.id,
  ]);
});

it("keeps a shared bot's nightly evidence, search, model and usage personal", async () => {
  const { owner, member, send, thread, target } = await sharedBotNight("personal");
  const { botId, userId } = target;
  await owner.toggle(true);
  await owner.send("Before sharing");
  await owner.night();
  await prisma.bot.update({
    where: { id: botId },
    data: { visibility: "people", shares: { create: { userId } } },
  });
  const third = await sharedBotNight("third", owner);
  await third.member.toggle(true);
  const other = await third.send("Third message");
  await third.member.night();
  expect(third.member.runs).toHaveLength(0);
  await prisma.botShare.create({ data: { botId, userId: third.member.userId } });
  const theirs = await owner.send("Owner message");
  const mine = await send("Member message");
  await prisma.sessionEntry.create({
    data: {
      id: "member-recap",
      sessionId: thread.sessionId,
      seq: 1,
      botId,
      type: "run.recap",
      payload: {
        recap: { state: "available", facts: { version: 1, results: ["Printed"], references: [] } },
      },
    },
  });
  await prisma.memory.createMany({
    data: [
      { ...owner.target, id: "ownfact", text: "Owner fact", createdAt },
      { ...target, id: "myfact", text: "Member fact", createdAt },
      { id: "ownall", userId: owner.userId, text: "Owner account", createdAt },
      { id: "ownpast", userId: owner.userId, text: "Owner removed", hiddenAt: new Date() },
      { id: "myall", userId, text: "Member account", sourceThreadId: thread.id },
      { id: "mypast", userId, text: "Member removed", hiddenAt: new Date() },
      { id: "myspace", userId, spaceId: target.spaceId, text: "Member space", createdAt },
      { ...target, id: "teamfact", userId: null, text: "Team fact" },
      { ...target, id: "hidefact", text: "Member deletion", hiddenAt: new Date() },
    ],
  });
  await prisma.memoryDocument.create({
    data: { ...owner.target, scope: "team", path: "MEMORY.md", content: "Team note" },
  });
  await third.member.night();
  expect(third.member.runs).toMatchObject([{ threadId: third.thread.id }]);
  expect(JSON.parse(third.member.runs[0]!.prompt).messages).toMatchObject([{ id: other.id }]);
  await member.night();
  expect(member.runs).toHaveLength(0);
  const search = (r: AgentRunRequest) =>
    r.executeTool!("memory_grep", { in: "all", pattern: "Owner|Member|Team|Third" }, "search");
  const searches: unknown[] = [];
  await owner.night(async (r) => {
    searches.push(await search(r));
  });
  expect(owner.runs).toHaveLength(2);
  expect(JSON.parse(owner.runs[1]!.prompt)).toMatchObject({
    messages: [{ id: theirs.id }],
    alreadyRead: [{ text: "Before sharing" }],
    memories: [{ text: "Owner account" }, { text: "Owner fact" }],
    deleted: ["Owner removed"],
  });
  expect(owner.runs[1]!.prompt).not.toMatch(/Member|Team|Third/);
  await owner.toggle(false);
  await member.toggle(true);
  const { models, transport } = harnessRegistry["claude-code"];
  if (models.kind !== "managed" || transport.kind !== "controller") throw new Error("Missing CLI");
  vi.spyOn(models, "access").mockResolvedValue({});
  vi.spyOn(transport, "create").mockReturnValue(member.runtime);
  onTestFinished(() => vi.restoreAllMocks());
  await prisma.spaceMember.update({
    where: { id: "personal" },
    data: { agentHarness: "claude-code", harnessModel: "opus" },
  });
  const results: unknown[] = [];
  await member.night(async (r) => {
    searches.push(await search(r));
    results.push(
      await r.executeTool!("memory_read", { id: theirs.id }, "read"),
      await r.executeTool!("retire", { id: "teamfact", because: mine.id }, "retire"),
    );
    for (const because of [theirs.id, mine.id])
      results.push(
        await r.executeTool!("remember", { about: "bot", content: "Saved", because }, because),
      );
  });
  expect(member.runs).toMatchObject([{ threadId: thread.id, model: { id: "opus" } }]);
  expect(member.runs[0]!.prompt).not.toMatch(/Owner|Team|Third/);
  expect(JSON.parse(member.runs[0]!.prompt)).toMatchObject({
    messages: [{ id: mine.id }, { text: "Printed" }],
    memories: [{ text: "Member fact" }, { text: "Member space" }],
    deleted: ["Member deletion"],
  });
  expect(await prisma.memory.count({ where: { id: "hidefact" } })).toBe(0);
  expect(searches).toMatchObject([
    {
      lines: [
        { excerpt: "Owner message" },
        { excerpt: "Owner account" },
        { excerpt: "Owner fact" },
      ],
    },
    {
      lines: [
        { excerpt: "Member message" },
        { excerpt: "Member fact" },
        { excerpt: "Member space" },
      ],
    },
  ]);
  expect(results).toMatchObject([
    { error: expect.any(String) },
    { error: expect.any(String) },
    { error: expect.any(String) },
    { created: true },
  ]);
  expect(await prisma.memory.findMany({ where: { botId, text: "Saved" } })).toMatchObject([
    { userId, sourceThreadId: thread.id, sourceMessageId: mine.id },
  ]);
  expect(await prisma.usageRecord.count({ where: { ...target, category: "night" } })).toBe(1);
});

it("limits every harness to memory calls and skips inaccessible and archived bots", async () => {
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
  expect(f.runs.map((r) => r.botId)).toEqual([f.botId, claude.botId, codex.botId, shared.botId]);
  for (const run of f.runs)
    expect(run.tools.map((t) => t.name).sort()).toEqual([
      "memory_grep",
      "memory_read",
      "remember",
      "retire",
    ]);
  expect(refused).toEqual(Array(4).fill({ error: "Unavailable" }));
});

it("reports partial failure, coalesces retries and leaves an interrupted review unfinished", async () => {
  const f = await fixture("retry");
  const other = await f.addBot("-b");
  await f.send("First");
  await other.send("Second");
  const status = () => prisma.user.findUniqueOrThrow({ where: { id: f.userId } });
  const running = {
    nightStartedAt: expect.any(Date),
    nightEndedAt: null,
    nightFailed: false,
    nightFailedBotIds: [],
  };
  await f.toggle(true);
  expect(await status()).toMatchObject(running);
  await f.night(async (r) => {
    if (r.botId === f.botId) throw new Error("Offline");
  });
  expect(await other.cursor()).toBe(0);
  expect(await status()).toMatchObject({
    nightEndedAt: expect.any(Date),
    nightFailed: true,
    nightFailedBotIds: [f.botId],
  });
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

/** Codex needs a sign-in, Claude Code works. Returns Claude Code's access check. */
function signedOutOfCodex(runtime: AgentRuntime) {
  const { "claude-code": claude, codex } = harnessRegistry;
  for (const { transport } of [claude, codex]) {
    if (transport.kind !== "controller") throw new Error("Missing CLI");
    vi.spyOn(transport, "create").mockReturnValue(runtime);
  }
  if (claude.models.kind !== "managed" || codex.models.kind !== "managed")
    throw new Error("Missing CLI");
  onTestFinished(() => vi.restoreAllMocks());
  vi.spyOn(codex.models, "access").mockResolvedValue({ error: "Sign in again" });
  return vi.spyOn(claude.models, "access").mockResolvedValue({});
}

it("reviews signed-out hosted bots with the chosen night model, never bots that may be local", async () => {
  const f = await fixture("signed-out");
  const { userId } = f.actor;
  const key = await new EncryptedSecretStore("fixture").put(
    JSON.stringify({ type: "oauth", access: "old", refresh: "old", expires: 0 }),
    { ...f.actor, traceId: "test", operationId: "test", signal: new AbortController().signal },
  );
  await prisma.secret.create({ data: { ...key, kind: "model", userId } });
  await prisma.userModelCredential.create({
    data: { userId, provider: "xai", label: "Expired", secretId: key.id },
  });
  const codex = await f.addBot("-codex");
  const unknown = await f.addBot("-unknown");
  for (const [id, modelProvider, modelId] of [
    [f.botId, "xai", "grok-4.6"],
    [codex.botId, "codex", "gpt-6-sol"],
    [unknown.botId, "openai-compatible", "disconnected"],
  ] as const)
    await prisma.bot.update({ where: { id }, data: { modelProvider, modelId } });
  const access = signedOutOfCodex(f.runtime).mockResolvedValue({ error: "Unavailable" });
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline"));
  for (const bot of [f, codex, unknown]) await bot.send("Review this");
  await f.toggle(true);
  await f.night();
  expect(f.runs).toEqual([]);
  await prisma.user.update({
    where: { id: userId },
    data: { nightModelProvider: "claude-code", nightModelId: "sonnet" },
  });
  await f.night();
  expect(f.runs).toEqual([]);
  access.mockResolvedValue({});
  await f.night();
  expect(f.runs.map((r) => [r.botId, r.model.id])).toEqual([
    [f.botId, "sonnet"],
    [codex.botId, "sonnet"],
  ]);
  expect(await unknown.cursor()).toBeNull();
  // Someone searching from another agent is told to connect a model, not that the search broke.
  await prisma.user.update({ where: { id: userId }, data: { primaryBotId: f.botId } });
  const deps = { prisma, secretStore: new EncryptedSecretStore("fixture"), runtime: f.runtime };
  const { signal } = new AbortController();
  expect(await recallForUser(deps, userId, f.botId, "What is due?", [], signal)).toEqual({
    error: expect.stringContaining("no working model"),
  });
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
  await f.toggle(true);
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

async function sharedNight(label: string) {
  const f = await fixture(label);
  const where = { id: f.userId };
  await prisma.user.update({ where, data: { primaryBotId: f.botId } });
  await f.toggle(true);
  return { ...f, status: () => prisma.user.findUniqueOrThrow({ where }) };
}

it("adds and corrects personal memories across member spaces without changing their audience", async () => {
  const f = await fixture("manual");
  const peer = await fixture("manual-peer");
  const deps = { prisma, memory: new MarkdownMemoryStore(prisma) };
  const save = (input: Parameters<typeof saveMemory>[2]) => saveMemory(deps, f.actor, input);
  const spaceId = "print-room";
  await f.addSpace(spaceId);
  const personal = await save({ spaceId: null, text: "Metric units" });
  const space = await save({ spaceId, text: "Blue paper" });
  const edit = { id: space.id, text: "Cream paper" };
  const corrected = await save(edit);
  expect(await save(edit)).toEqual(corrected);
  await expect(save({ ...edit, text: "White paper" })).rejects.toThrow(MemoryConflictError);
  expect(await accountMemories(prisma, f.actor)).toMatchObject([
    { spaceId: null, records: [{ id: personal.id, text: "Metric units" }] },
    { spaceId, records: [{ id: corrected.id, text: edit.text }] },
  ]);
  await expect(save({ spaceId: peer.actor.spaceId, text: "Private" })).rejects.toThrow(
    IsolationError,
  );
  await expect(saveMemory(deps, peer.actor, { id: personal.id, text: "Private" })).rejects.toThrow(
    IsolationError,
  );
  await prisma.memory.createMany({
    data: [
      { ...f.target, id: "team", userId: null, text: "Team" },
      {
        ...f.target,
        id: "local",
        text: "Morning",
        sourceThreadId: f.threadId,
        sourceMessageId: (await f.send("Morning")).id,
        seenIn: ["calendar"],
      },
    ],
  });
  await expect(save({ id: "team", text: "Private" })).rejects.toThrow(IsolationError);
  const bot = await save({ id: "local", text: "Evening" });
  expect(await prisma.memory.findUnique({ where: bot })).toMatchObject({
    ...f.target,
    text: "Evening",
    sourceThreadId: null,
    sourceMessageId: null,
    seenIn: [],
  });
  await deleteMemory(prisma, f.actor, bot.id);
  await expect(save({ id: bot.id, text: "Morning" })).rejects.toThrow(IsolationError);
});

it.each(["replace", "retire", "manual"])(
  "an older message cannot undo a later correction (%s)",
  async (action) => {
    const f = await sharedNight(`later-${action}`);
    const other = await f.addBot("-proofs");
    const old = await other.send("The stamp is a star");
    await prisma.sessionEntry.update({
      where: { id: old.id },
      data: { createdAt: new Date("2025-01-01") },
    });
    const update = await f.send("The stamp is now a leaf");
    const { id } = await prisma.memory.create({
      data: {
        ...other.target,
        id: action,
        createdAt: new Date("2025-01-02"),
        text: "Leaf stamp",
        sourceThreadId: action === "manual" ? null : f.threadId,
        sourceMessageId: action === "manual" ? null : update.id,
      },
    });
    const scope = { ...other.target, threadId: other.threadId, through: 10 };
    const edit = (because: string) =>
      writeNightMemory(
        prisma,
        scope,
        action !== "retire" ? { content: "Star stamp", replaces: [id], because } : { id, because },
      );
    expect(await edit(old.id)).toHaveProperty("error");
    const latest = await other.send("We switched back to the star");
    await prisma.sessionEntry.update({
      where: { id: latest.id },
      data: { createdAt: new Date("2025-01-03") },
    });
    expect(await edit(latest.id)).not.toHaveProperty("error");
  },
);

it("keeps facts saved elsewhere read-only at night but can learn a later change here", async () => {
  const f = await sharedNight("saved-away");
  await f.addSpace("print");
  const other = await f.addBot("-proofs", "print", "Proofs");
  const source = await f.send("Use a leaf stamp and print on blue paper");
  const later = await f.send("We changed the stamp again. Use a red wheel.");
  const saved = { ...other.target, sourceThreadId: f.threadId, sourceMessageId: source.id };
  await prisma.memory.createMany({
    data: [
      { ...saved, id: "leaf", text: "Leaf stamp" },
      { ...saved, id: "paper", botId: null, text: "Blue paper" },
      { ...other.target, id: "unrel", text: "Unrelated" },
    ],
  });
  const corrected = await prisma.memory.create({
    data: { ...other.target, botId: null, id: "cream", text: "Cream paper" },
  });
  await prisma.memory.update({ where: { id: "paper" }, data: { replacedById: corrected.id } });
  const edits: unknown[] = [];
  await f.night(async (r) => {
    const { messages } = JSON.parse(r.prompt);
    if (!messages) return;
    for (const id of ["leaf", "paper"])
      edits.push(await r.executeTool!("retire", { id, because: source.id }, id));
    await r.executeTool!(
      "remember",
      { about: "bot", content: "Red wheel stamp", because: messages.at(-1).id },
      "newer",
    );
  });
  expect(await prisma.memory.findMany({ where: { ...f.target, ...activeMemory } })).toMatchObject([
    { text: "Red wheel stamp", sourceMessageId: later.id },
  ]);
  const review = f.runs.map((r) => JSON.parse(r.prompt)).find((r) => r.messages);
  expect(review.memories).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: "Leaf stamp",
        about: "another bot",
        alreadySavedFrom: source.id,
      }),
      expect.objectContaining({
        text: "Blue paper",
        about: "another space",
        alreadySavedFrom: source.id,
      }),
    ]),
  );
  expect(review.memories).toHaveLength(2);
  expect(edits).toMatchObject([{ error: expect.any(String) }, { error: expect.any(String) }]);
});

it("keeps private bot corrections on one bot and preserves the primary chat as evidence", async () => {
  const f = await sharedNight("correction");
  const { userId } = f.actor;
  const secretStore = new EncryptedSecretStore("fixture");
  const store = createMemoryStore(prisma, secretStore);
  const primary = { id: f.botId, userId };
  const source = await f.send("Use the violet box");
  const context = {
    ...f.actor,
    operationId: "save",
    traceId: "save",
    signal: new AbortController().signal,
  };
  const correct = (id: string, text: string) =>
    store.save(
      {
        scope: "bot",
        botId: f.botId,
        text,
        sourceMessageId: source.id,
        sourceThreadId: f.threadId,
        replaces: {
          id,
          botId: f.botId,
          personal: "user",
          otherBots: true,
          team: true,
          keepLevel: true,
        },
      },
      context,
    );
  const a = await f.addBot("-one");
  const b = await f.addBot("-two");
  const peer = await fixture("separate");
  const hidden = [];
  for (const [id, settings] of [
    ["public", { visibility: "space" }],
    ["archive", { archivedAt: new Date() }],
    ["localbot", { modelProvider: "local", modelId: "small" }],
    ["left", {}],
    ["deleting", {}],
  ] as const) {
    const spaceId = `private-${id}`;
    await f.addSpace(spaceId);
    const bot = await f.addBot(`-${id}`, spaceId);
    if (id === "left")
      await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId, userId } } });
    else if (id === "deleting")
      await prisma.space.update({ where: { id: spaceId }, data: { deletingAt: new Date() } });
    else await prisma.bot.update({ where: { id: bot.botId }, data: settings });
    hidden.push({ ...bot.target, id });
  }
  const foreign = await peer.addBot("-foreign", f.actor.spaceId);
  hidden.push(
    { ...foreign.target, userId, id: "notmine" },
    { ...a.target, userId: peer.userId, id: "visitor2" },
    { ...b.target, userId: null, id: "team2" },
  );
  await prisma.memory.createMany({
    data: [...hidden, { ...a.target, id: "blue" }, { ...b.target, id: "green" }].map((row) => ({
      ...row,
      text: `${row.id} storage box`,
    })),
  });
  const scope = await recallScope({ prisma, secretStore }, f.actor, primary, true);
  const search = await searchMemory(prisma, scope, "memory_grep", {
    in: "memories",
    pattern: "box",
  });
  if (!("lines" in search)) throw Error(search.error);
  expect(search.lines.map(({ id, author }) => [id, author]).sort()).toEqual([
    ["blue", `memory: Studio (${a.botId})`],
    ["green", `memory: Studio (${b.botId})`],
  ]);
  const hints = await similarMemories(prisma, [], "saved", "Violet storage box", scope);
  expect(hints.map((row) => row.id).sort()).toEqual(["blue", "green"]);
  for (const { id } of hidden)
    await expect(correct(id, "Denied"), id).rejects.toThrow("Memory not found");
  await prisma.bot.update({ where: { id: b.botId }, data: { visibility: "people" } });
  expect(await searchMemory(prisma, scope, "memory_read", { id: "green" })).toHaveProperty("error");
  await expect(correct("green", "Stale")).rejects.toThrow("Memory not found");
  const alternatives = ["Violet box", "Purple box"];
  const previous = await f.send("Other storage");
  for (const text of alternatives) {
    await store.save(
      { scope: "space", text, sourceThreadId: f.threadId, sourceMessageId: previous.id },
      context,
    );
    await store.save(
      { scope: "user", text, sourceThreadId: f.threadId, sourceMessageId: source.id },
      context,
    );
  }
  const results = await Promise.allSettled(alternatives.map((text) => correct("blue", text)));
  const current = await prisma.memory.findFirstOrThrow({ where: { ...a.target, ...activeMemory } });
  expect(
    await prisma.memory.count({ where: { userId, sourceMessageId: previous.id, ...activeMemory } }),
  ).toBe(2);
  expect(
    await prisma.memory.findMany({ where: { userId, spaceId: null, ...activeMemory } }),
  ).toMatchObject([{ text: alternatives.find((text) => text !== current.text) }]);
  expect(results).toContainEqual(
    expect.objectContaining({
      status: "rejected",
      reason: expect.objectContaining({ current: { id: current.id, text: current.text } }),
    }),
  );
  expect(await prisma.memory.count({ where: { replacedById: current.id } })).toBe(1);
  expect(await listMemories(prisma, f.actor, a.botId)).toMatchObject([
    { id: current.id, source: { botId: f.botId, messageId: source.id } },
  ]);
  await prisma.memory.create({
    data: { ...a.target, id: "extra", text: "A duplicate", createdAt: new Date("2025-01-01") },
  });
  const merged = await writeNightMemory(
    prisma,
    { ...a.target, threadId: a.threadId, through: 0 },
    { content: "Violet box for storage", replaces: [current.id, "extra"] },
  );
  expect(merged).toHaveProperty("id");
  expect(await listMemories(prisma, f.actor, a.botId)).toMatchObject([
    { text: "Violet box for storage", source: { botId: f.botId, messageId: source.id } },
  ]);
});

it("preserves each source's audience and evidence, including cross-level and primary moves", async () => {
  const f = await sharedNight("audience");
  const { userId, spaceId } = f.actor;
  const a = await f.addBot("-b", spaceId, "Chat");
  const b = await f.addBot("-c", spaceId, "Offline");
  await f.addSpace("studio");
  const c = await f.addBot("-d", "studio", "Orders");
  const github = await f.addBot("-github", "studio", "Build");
  const home = { userId, spaceId, botId: null };
  const studio = { userId, spaceId: "studio", botId: null };
  const user = { userId, spaceId: null, botId: null };
  await prisma.messagingIdentity.create({
    data: { ...a.target, provider: "fixture", address: "example" },
  });
  const routine = { name: "Inbound", prompt: "Check", crons: [] };
  await prisma.routine.createMany({
    data: [
      { ...routine, ...c.target, active: true, webhookEnabled: true },
      { ...routine, ...github.target, active: true, githubEnabled: true },
      { ...routine, ...b.target, active: false, webhookEnabled: true },
    ],
  });
  const peer = await fixture("caller");
  await prisma.agentConnection.createMany({
    data: [
      { requesterBotId: peer.botId, targetBotId: f.botId, status: "approved" },
      { requesterBotId: peer.botId, targetBotId: b.botId, status: "pending" },
    ],
  });
  const sources = {
    p: f.target,
    a: a.target,
    b: b.target,
    c: c.target,
    github: github.target,
    home,
    studio,
    user,
  };
  const cases: [(keyof typeof sources)[], keyof typeof sources][] = [
    [["a", "a"], "a"],
    [["a"], "home"],
    [["a", "b"], "home"],
    [["p", "c"], "studio"],
    [["p"], "studio"],
    [["c", "a"], "user"],
    [["a", "home"], "home"],
    [["home", "studio"], "user"],
    [["user", "a"], "user"],
    [["p", "p"], "p"],
    [["studio"], "user"],
    [["github"], "studio"],
  ];
  const message = await f.send("Evidence");
  await prisma.thread.update({ where: { id: f.threadId }, data: { dreamedSeq: 0 } });
  const proof = {
    sourceMessageId: message.id,
    sourceThreadId: f.threadId,
    createdAt: new Date("2026-03-03"),
  };
  const ids = cases.map(([places], i) => places.map((_, j) => `ac${i}-${j}`));
  await prisma.memory.createMany({
    data: cases.flatMap(([places], i) =>
      places.map((place, j) => ({
        ...sources[place],
        id: ids[i]![j]!,
        text: `fact ${i}.${j}`,
        createdAt: new Date("2026-03-01"),
        ...(i === 0 && j === 1 && proof),
      })),
    ),
  });
  const refused: unknown[] = [];
  const label = (id: string) => `audience (${id})`;
  await f.night(async (r) => {
    const save = (replaces: string[], about: string, space?: string, content = "incorrect") =>
      r.executeTool!("remember", { content, about, replaces, space }, "merge");
    refused.push(
      await save([], "user"),
      await save(ids[1]!, "bot"),
      await save(ids[1]!, "space"),
      await save(ids[1]!, "space", label("studio")),
      await save(ids[2]!, "bot"),
      await save(ids[5]!, "space", label("studio")),
      await save(ids[6]!, "bot"),
      await save(ids[7]!, "space", label(spaceId)),
      await save(ids[8]!, "space", label(spaceId)),
    );
    for (const [i, [, place]] of cases.entries()) {
      const dest = sources[place];
      await save(
        ids[i]!,
        dest.botId ? "bot" : dest.spaceId ? "space" : "user",
        !dest.botId && dest.spaceId ? label(dest.spaceId) : undefined,
        `fact ${i}.0`,
      );
    }
    refused.push(await save(ids[4]!, "user"));
  });
  const {
    spaces,
    memories,
  }: {
    spaces: { label: string; bots: string[] }[];
    memories: { bot?: string; answersOthers?: boolean }[];
  } = JSON.parse(f.runs[0]!.prompt);
  expect(spaces.map(({ label, bots }) => [label, bots.sort()]).sort()).toEqual([
    [label(spaceId), ["Chat", "Offline", "Studio"]],
    [label("studio"), ["Build", "Orders"]],
  ]);
  for (const bot of ["Chat", "Orders", "Build", "Studio"])
    expect(memories.find((m) => m.bot === bot)).toMatchObject({ answersOthers: true });
  expect(memories.find((m) => m.bot === "Offline")).not.toHaveProperty("answersOthers");
  const rows = await prisma.memory.findMany({ where: { userId } });
  const active = rows.filter((r) => !r.replacedById);
  expect(active).toHaveLength(cases.length);
  for (const [i, [, place]] of cases.entries()) {
    const result = active.find((m) => m.text === `fact ${i}.0`)!;
    expect(result).toMatchObject({ ...sources[place], ...(i === 0 && proof) });
    expect(
      rows
        .filter((m) => m.replacedById === result.id)
        .map((m) => m.id)
        .sort(),
    ).toEqual(ids[i]);
  }
  expect(refused).toMatchObject([
    ...Array(9).fill({ error: expect.any(String) }),
    { current: { id: active.find((m) => m.text === "fact 4.0")!.id } },
  ]);
  await b.send("Unread");
  await f.night(async (r) => {
    if (r.botId === b.botId) throw new Error("offline");
  });
  expect((await f.status()).nightFailed).toBe(true);
  expect(f.runs.slice(1).map((r) => r.botId)).toEqual([b.botId, f.botId]);
  await f.night();
  expect(f.runs.slice(3).map((r) => r.botId)).toEqual([b.botId]);
});

it("checks membership, shared readers and daytime replacements again during the shared pass", async () => {
  const f = await sharedNight("access");
  const peer = await fixture("elsewhere");
  const { userId, spaceId } = f.actor;
  await f.addSpace("leaving");
  await f.addSpace("closing");
  await prisma.memory.createMany({
    data: [
      { ...f.target, id: "sPrivate", text: "Private" },
      { ...f.target, id: "sEdit", text: "Original" },
      { ...f.target, id: "sDelete", text: "Later removed" },
      { userId, spaceId, id: "sSpace", text: "In space" },
      { userId, spaceId: "leaving", id: "sLeaving", text: "Leaving" },
      { userId, spaceId: "closing", id: "sClosing", text: "Closing" },
      { ...peer.target, id: "sPeer", text: "Other person" },
    ],
  });
  const errors: unknown[] = [];
  let current: { id: string } | undefined;
  await f.night(async (r) => {
    const save = (id: string, space?: string) =>
      r.executeTool!(
        "remember",
        { content: "Wrong", about: space ? "space" : "user", space, replaces: [id] },
        id,
      );
    await prisma.spaceMember.delete({ where: { id: "leaving" } });
    await prisma.space.update({ where: { id: "closing" }, data: { deletingAt: new Date() } });
    await prisma.bot.create({
      data: { userId: peer.userId, spaceId, name: "Shared", color: "blue", visibility: "space" },
    });
    current = await new MarkdownMemoryStore(prisma).save(
      {
        scope: "bot",
        botId: f.botId,
        text: "Corrected",
        sourceMessageId: null,
        sourceThreadId: null,
        replaces: { id: "sEdit", botId: f.botId, personal: false, team: false, keepLevel: true },
      },
      { ...f.actor, operationId: "day", traceId: "test", signal: new AbortController().signal },
    );
    for (const id of ["sPeer", "sLeaving", "sClosing", "sSpace"]) errors.push(await save(id));
    for (const id of [spaceId, "leaving", "closing"])
      errors.push(await save("sPrivate", `access (${id})`));
    errors.push(await save("sEdit"));
    await deleteMemory(prisma, f.actor, "sDelete");
    errors.push(
      await r.executeTool!(
        "remember",
        { about: "user", content: "Wrong", replaces: ["sPrivate", "sDelete"] },
        "deleted",
      ),
    );
    const setPrimary = (primaryBotId: string | null) =>
      prisma.user.update({ where: { id: userId }, data: { primaryBotId } });
    await setPrimary(null);
    errors.push(await save("sPrivate"));
    await setPrimary(f.botId);
    await f.toggle(false);
    errors.push(await save("sPrivate"));
  });
  expect(errors).toMatchObject([
    ...Array(7).fill({ error: expect.any(String) }),
    { current: { id: current?.id, text: "Corrected" } },
    { error: expect.stringMatching(/deleted.*copies/i) },
    { error: expect.any(String) },
    { error: expect.any(String) },
  ]);
  expect(await prisma.memory.count({ where: { userId, text: "Wrong" } })).toBe(0);
});

it("retries a failed shared run without messages, retains recent deletions and skips local models", async () => {
  const f = await sharedNight("retry-shared");
  await f.addBot("-silent", f.actor.spaceId, "No memories");
  const local = await f.addBot("-local");
  const restrict = (id: string) =>
    prisma.bot.update({ where: { id }, data: { modelProvider: "local", modelId: "private" } });
  await restrict(local.botId);
  const old = await f.addBot("-old");
  await prisma.bot.update({ where: { id: old.botId }, data: { archivedAt: new Date() } });
  await f.addSpace("left-review");
  await prisma.spaceMember.delete({ where: { id: "left-review" } });
  await prisma.memory.createMany({
    data: [
      { ...f.target, id: "tOpen", text: "Visible" },
      { ...local.target, id: "tLocal", text: "Local" },
      { ...local.target, id: "tSecret", text: "Local deletion", hiddenAt: new Date() },
      { ...old.target, id: "tGone", text: "Archived deletion", hiddenAt: new Date() },
      {
        userId: f.userId,
        spaceId: "left-review",
        id: "tLeft",
        text: "Former space",
        hiddenAt: new Date(),
      },
      { ...f.target, id: "tHidden", text: "Removed", hiddenAt: new Date() },
      { ...f.target, id: "tOld", text: "Expired", hiddenAt: new Date(Date.now() - 31 * 86400000) },
    ],
  });
  const hidden = () =>
    prisma.memory.count({ where: { userId: f.userId, hiddenAt: { not: null } } });
  await f.night(async () => {
    throw new Error("offline");
  });
  expect(await f.status()).toMatchObject({
    nightFailed: true,
    nightFailedBotIds: [],
    tidiedHash: null,
  });
  expect(await hidden()).toBe(4);
  expect(JSON.parse(f.runs[0]!.prompt).deleted.sort()).toEqual(["Expired", "Removed"]);
  await f.toggle(true);
  await f.night();
  expect(JSON.parse(f.runs[1]!.prompt)).toEqual({
    spaces: [{ label: "retry-shared", bots: expect.arrayContaining(["Studio", "No memories"]) }],
    memories: [expect.objectContaining({ id: "tOpen" })],
    deleted: ["Removed"],
  });
  expect(JSON.parse(f.runs[1]!.prompt).spaces[0].bots).toHaveLength(2);
  expect(f.runs[1]!.tools.map((t) => t.name)).toEqual(["remember"]);
  expect(await hidden()).toBe(0);
  expect(await f.status()).toMatchObject({ nightFailed: false, tidiedHash: expect.any(String) });
  await f.night();
  expect(f.runs).toHaveLength(2);
  await prisma.memory.create({ data: { ...f.target, id: "tAfter", text: "Later" } });
  await f.send("Before the shared pass");
  await f.night(async (r) => {
    if (JSON.parse(r.prompt).messages) await deleteMemory(prisma, f.actor, "tOpen");
  });
  expect(JSON.parse(f.runs[3]!.prompt).deleted).toEqual(["Visible"]);
  expect(await hidden()).toBe(1);
  await prisma.memory.create({ data: { ...f.target, id: "tAgain", text: "Another change" } });
  await restrict(f.botId);
  await f.night();
  expect(f.runs).toHaveLength(4);
  expect((await f.status()).nightFailed).toBe(false);
});

it("binds night citations to successful reads and checks effects, rules and revocation even through catalogs", async () => {
  const f = await sharedNight("reads");
  const { userId, spaceId } = f.target;
  const work = `${spaceId}-work`;
  await f.addSpace(work);
  const server = await prisma.mcpServer.create({
    data: { spaceId: work, userId, slug: "inbox", name: "Inbox", transport: "streamable_http" },
  });
  const accounts = await Promise.all(
    ["One", "Two"].map((displayName) =>
      prisma.connection.create({
        data: {
          spaceId,
          userId,
          displayName,
          provider: "CAL",
          providerRef: `ref${displayName}`,
          status: "connected",
        },
      }),
    ),
  );
  const tool = (name: string, readOnly = true): ConnectorTool => ({
    name,
    readOnly,
    description: name,
    inputSchema: { type: "object", properties: {} },
    route: { connectorId: "mcp", resourceId: server.id, toolName: name },
  });
  const entries = catalogEntries([
    tool("list_mail"),
    tool("send_mail"),
    tool("get_draft", false),
    tool("read_private"),
  ]);
  const calendar = {
    ...tool("CAL_LIST"),
    route: { connectorId: "composio", resourceId: "cal", toolName: "CAL_LIST" },
    inputSchema: { type: "object", properties: { composio_account: { type: "string" } } },
  };
  const dispatched: string[] = [];
  const connector: ConnectorProvider = {
    describe() {
      throw new Error("Unused");
    },
    async discoverTools() {
      return [calendar, tool("update_item"), ...lazyCatalogTools("mcp", "mcp", "MCP", entries)];
    },
    async resolveCall(call) {
      return call.tool === "mcp_execute_tool" ? resolveCatalogCall(call, entries) : undefined;
    },
    async *execute(call) {
      dispatched.push(call.connectionId!);
      yield { type: "result", data: { body: "x".repeat(150000) } };
    },
  };
  const rule = (matchValue: string, effect = "require_approval") =>
    prisma.actionApprovalRule.create({
      data: {
        spaceId: work,
        createdByUserId: userId,
        effect,
        matchKind: "tool",
        matchValue,
      },
    });
  await rule("read_private");
  await rule("send_mail", "always_allow");
  await rule("list_mail", "always_allow");
  let failure: unknown;
  let complete = false;
  await f.night(
    async (r) => {
      if (!r.tools.some((t) => t.name === "record_observation")) return;
      try {
        const call = (name: string, args: Record<string, unknown> = {}) =>
          r.executeTool!(name, args, "read");
        const catalog = (name: string) =>
          call("mcp_execute_tool", { id: `${server.id}:${name}`, arguments: {} });
        const names = JSON.stringify(await call("mcp_search_tools"));
        expect(names).toContain("list_mail");
        for (const name of ["send_mail", "get_draft", "read_private"]) {
          expect(names).not.toContain(name);
          expect(await catalog(name)).toHaveProperty("error");
        }
        expect(await call("update_item")).toHaveProperty("error");
        const labels: string[] = JSON.parse(r.prompt).apps;
        const two = labels.find((label) => label.startsWith("Two"))!;
        expect(two).toContain("CAL");
        const observe = (seenIn: string[], id?: string) =>
          call("record_observation", { id, text: "A recurring conflict", seenIn });
        expect(await observe([two])).toHaveProperty("error");
        const cal = await call("CAL_LIST", { composio_account: "Two" });
        expect(cal).toMatchObject({ app: two, data: { truncated: true } });
        expect(JSON.stringify(cal).length).toBeLessThan(17000);
        expect(
          await call("record_observation", { text: "x".repeat(181), seenIn: [two] }),
        ).toMatchObject({
          error: expect.stringContaining("180"),
        });
        const mail = (await catalog("list_mail")) as { app: string };
        expect(mail.app).toContain("Inbox");
        const { id } = (await observe([two, mail.app])) as { id: string };
        expect(await visibleObservations(prisma, userId)).toMatchObject([
          { id, seenIn: [accounts[1]!.id, server.id] },
        ]);
        expect(await call("drop_observation", { id, because: "not-person" })).toHaveProperty(
          "error",
        );
        await dismissObservation(prisma, userId, id);
        expect(await observe([two], id)).toHaveProperty("error");
        expect(await observe([two])).toHaveProperty("error");
        await rule("list_mail");
        expect(await catalog("list_mail")).toHaveProperty("error");
        await prisma.connection.update({
          where: { id: accounts[1]!.id },
          data: { nightRead: false },
        });
        expect(await call("write_journal", { app: two, text: "Late edit" })).toHaveProperty(
          "error",
        );
        expect(await call("CAL_LIST", { composio_account: "Two" })).toHaveProperty("error");
        expect(dispatched).toEqual([accounts[1]!.id, server.id]);
        const one = labels.find((label) => label.startsWith("One"))!;
        // Two reads above and sixty more use 992,000 characters, leaving one partial result.
        const readOne = () => call("CAL_LIST", { composio_account: "One" });
        for (let i = 0; i < 60; i++) expect(await readOne()).toMatchObject({ app: one });
        const last = await readOne();
        expect(last).toMatchObject({ app: one, data: { truncated: true } });
        expect(last).toHaveProperty("data.excerpt.length", 8_000);
        expect(await readOne()).toHaveProperty("error", expect.stringContaining("Reading limit"));
        expect(await call("write_journal", { app: one, text: "Read cut short." })).toEqual({
          ok: true,
        });
        expect(
          await call("record_observation", { text: "A weekly meeting", seenIn: [one] }),
        ).toHaveProperty("id");
        expect(await visibleObservations(prisma, userId)).toMatchObject([
          { seenIn: [accounts[0]!.id] },
        ]);
        complete = true;
      } catch (error) {
        failure = error;
      }
    },
    undefined,
    connector,
  );
  if (failure) throw failure;
  expect(complete).toBe(true);
});

it("dates changes by activity and retains deletion evidence across a failed app review", async () => {
  const f = await sharedNight("dated");
  const { userId, spaceId } = f.target;
  const app = await prisma.mcpServer.create({
    data: { userId, spaceId, slug: "docs", name: "Docs", transport: "streamable_http" },
  });
  const msg = await f.send("Use blue");
  await prisma.memory.createMany({
    data: [
      {
        ...f.target,
        id: "insblue",
        text: "Use blue",
        sourceMessageId: msg.id,
        createdAt: new Date("2025-03-01"),
      },
      { ...f.target, id: "inshide", text: "Retired rule", hiddenAt: new Date() },
      {
        ...f.target,
        id: "insdel",
        text: "Deleted rule",
        seenIn: [app.id],
        hiddenAt: new Date("2025-01-01"),
      },
    ],
  });
  const connector: ConnectorProvider = {
    describe() {
      throw new Error("Unused");
    },
    async discoverTools() {
      return [
        {
          name: "list_docs",
          description: "Read docs",
          readOnly: true,
          inputSchema: { type: "object" },
          route: { connectorId: "mcp", resourceId: app.id, toolName: "list_docs" },
        },
      ];
    },
    async *execute() {
      yield { type: "result", data: "I now use green" };
    },
  };
  const results: unknown[] = [];
  const step = async (r: AgentRunRequest) => {
    if (!r.tools.some((t) => t.name === "record_observation")) return;
    const read = (await r.executeTool!("list_docs", {}, "docs")) as { app: string };
    for (const date of ["2025-01-01", "2999-01-01", "2025-04-01"])
      results.push(
        await r.executeTool!(
          "remember",
          { content: "Use green", seenIn: [read.app], date, replaces: ["insblue"], about: "bot" },
          "change",
        ),
      );
    throw new Error("Interrupted after writing");
  };
  await f.night(step, undefined, connector);
  expect(results).toEqual([
    { error: expect.any(String) },
    { error: expect.any(String) },
    { created: true, id: expect.any(String) },
  ]);
  expect(await f.status()).toMatchObject({ nightFailed: false, nightEndedAt: expect.any(Date) });
  const rows = () => prisma.memory.findMany({ where: { userId }, orderBy: { text: "asc" } });
  expect(await rows()).toMatchObject([
    { id: "insdel" },
    { id: "insblue", replacedById: expect.any(String) },
    { text: "Use green", seenIn: [app.id], createdAt: new Date("2025-04-01") },
  ]);
  await f.night(undefined, undefined, connector);
  expect(JSON.parse(f.runs.at(-1)!.prompt)).toMatchObject({ deleted: ["Deleted rule"] });
  expect(await f.status()).toMatchObject({ nightFailed: false });
  await f.toggle(false);
  expect((await rows()).some((r) => r.hiddenAt)).toBe(false);
});

it("promotes a visible observation once and expires only unseen observations after a month", async () => {
  const f = await sharedNight("promote");
  const { userId, spaceId } = f.target;
  const app = await prisma.mcpServer.create({
    data: { userId, spaceId, slug: "calendar", name: "Calendar", transport: "streamable_http" },
  });
  const source = { userId, seenIn: [app.id] };
  await prisma.observation.createMany({
    data: [
      { ...source, id: "keep", text: "A weekly meeting" },
      { ...source, id: "stale", text: "Old", lastSeenAt: new Date(Date.now() - 31 * 86400000) },
      { ...source, id: "recent", text: "New" },
    ],
  });
  const promote = () => dismissObservation(prisma, userId, "keep", true);
  const where = { id: userId };
  await prisma.user.update({ where, data: { primaryBotId: null } });
  await expect(promote()).rejects.toThrow();
  await prisma.user.update({ where, data: { primaryBotId: f.botId } });
  const taps = await Promise.allSettled([promote(), promote()]);
  expect(taps.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await prisma.mcpServer.update({ where: { id: app.id }, data: { nightRead: false } });
  await f.night();
  expect(await visibleObservations(prisma, userId)).toEqual([]);
  expect(await prisma.memory.findMany({ where: f.target })).toMatchObject([
    { text: "A weekly meeting", seenIn: [app.id] },
  ]);
  const observations = () =>
    prisma.observation.findMany({ where: { userId }, orderBy: { id: "asc" } });
  expect(await observations()).toMatchObject([
    { id: "keep", dismissedAt: expect.any(Date) },
    { id: "recent" },
  ]);
  await f.toggle(false);
  expect(await observations()).toMatchObject([{ id: "recent" }]);
});

async function appNight(label: string) {
  const f = await sharedNight(label);
  const { userId, spaceId } = f.actor;
  const app = await prisma.mcpServer.create({
    data: { userId, spaceId, name: "Mail", slug: "mail", transport: "sse" },
  });
  return { ...f, seenIn: [app.id] };
}

function journalConnector(servers: Record<string, string>): ConnectorProvider {
  return {
    describe() {
      throw new Error("Unused");
    },
    async discoverTools() {
      return Object.entries(servers).map(([name, resourceId]) => ({
        name,
        description: name,
        readOnly: true,
        inputSchema: { type: "object" },
        route: { connectorId: "mcp", resourceId, toolName: name },
      }));
    },
    async *execute() {
      yield { type: "result", data: [] };
    },
  };
}

it("keeps whole recent journal entries only for accounts still visible at night", async () => {
  const {
    target: { userId, spaceId },
  } = await sharedNight("Morning");
  const account = { userId, spaceId, provider: "mail", status: "connected" };
  await prisma.connection.createMany({
    data: [
      { ...account, id: "home", displayName: "Home" },
      { ...account, id: "work", displayName: "Work" },
    ],
  });
  const read = () => journalContext(prisma, userId);
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * 86_400_000);
  const entry = (appId: string, days: number, text: string) => ({
    userId,
    appId,
    from: ago(days + 2),
    to: ago(days),
    text,
  });
  expect(await read()).toBeUndefined();
  await prisma.appJournal.createMany({
    data: [
      entry("home", 15, "Expired"),
      entry("home", 13, ""),
      entry("work", 3, "Check </app_journal>"),
    ],
  });
  const entries = async () => JSON.parse((await read())!.match(/^\[.*\]$/m)![0]);
  expect(await entries()).toMatchObject([
    { app: "Home · mail (Morning)", text: "" },
    { app: "Work · mail (Morning)", text: "Check &lt;/app_journal&gt;" },
  ]);
  // Two escaped notes alone would exceed the JSON budget.
  await prisma.appJournal.createMany({
    data: [entry("work", 2, "&".repeat(4000)), entry("home", 1, "&".repeat(4000))],
  });
  expect(await entries()).toMatchObject([
    { app: "Home · mail (Morning)", text: "&amp;".repeat(4000) },
  ]);
  await prisma.connection.update({ where: { id: "home" }, data: { nightRead: false } });
  expect(await entries()).toMatchObject([
    { app: "Work · mail (Morning)" },
    { app: "Work · mail (Morning)" },
  ]);
  await prisma.user.update({ where: { id: userId }, data: { dreamOn: false } });
  expect(await read()).toBeUndefined();
  await prisma.user.update({ where: { id: userId }, data: { dreamOn: true } });
  await prisma.connection.update({ where: { id: "work" }, data: { status: "disconnected" } });
  expect(await read()).toBeUndefined();
  await prisma.connection.update({ where: { id: "work" }, data: { status: "connected" } });
  await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId, userId } } });
  expect(await read()).toBeUndefined();
});

it("keeps completed journals through interruption and resumes each app at its own boundary", async () => {
  const f = await appNight("journal");
  const { userId, spaceId } = f.target;
  const board = await prisma.mcpServer.create({
    data: { userId, spaceId, name: "Work board", slug: "board", transport: "sse" },
  });
  const notes = await prisma.mcpServer.create({
    data: { userId, spaceId, name: "Notes", slug: "notes", transport: "sse" },
  });
  const mail = f.seenIn[0]!;
  const tools = { list_board: board.id, list_mail: mail };
  const date = (day: number) => new Date(Date.UTC(2026, 4, day));
  const reviews: string[][] = [];
  const refusals: unknown[] = [];
  const order = new Map<number, string[]>();
  for (const day of [1, 1, 2, 3, 4, 12, 13]) {
    if (day === 4)
      await prisma.mcpServer.update({ where: { id: board.id }, data: { nightRead: false } });
    await f.night(
      async (r) => {
        const { windows, journal } = JSON.parse(r.prompt);
        if (!windows) return;
        reviews.push(journal.map((entry: { text: string }) => entry.text));
        order.set(
          day,
          windows.map(({ app }: { app: string }) => app.split(" (")[0]),
        );
        const label = (name: string) =>
          windows.find((w: { app: string }) => w.app.startsWith(name)).app;
        const write = (app: string, text: string) =>
          r.executeTool!("write_journal", { app, text }, "save");
        if (!windows.length) {
          if (day === 1)
            await r.executeTool!(
              "record_observation",
              {
                text: "The lab schedule keeps slipping.",
                seenIn: [journal[0].app],
              },
              "cite",
            );
          return;
        }
        if (day !== 3) {
          await r.executeTool!("list_mail", {}, "mail");
          await write(label("Mail"), day === 1 ? "" : "Mail update");
        }
        if (day === 2) throw new Error("Interrupted after mail");
        if (day <= 3) {
          await r.executeTool!("list_board", {}, "board");
          if (day === 3) refusals.push(await write(label("Mail"), "Unread mail"));
          await write(label("Work board"), "draft");
          await write(label("Work board"), "Board change");
        }
      },
      undefined,
      journalConnector(day === 12 ? {} : day === 3 ? { ...tools, list_notes: notes.id } : tools),
      date(day),
    );
  }
  expect(order.get(3)).toEqual(["Notes", "Work board", "Mail"]);
  expect(order.get(12)).toEqual([]);
  expect(await prisma.appJournal.count({ where: { userId, appId: notes.id } })).toBe(0);
  expect(refusals).toMatchObject([{ error: expect.any(String) }]);
  expect(reviews).toEqual([
    [],
    ["Board change"],
    ["Board change"],
    ["Board change", "Mail update"],
    ["Mail update"],
    ["Mail update", "Mail update"],
    ["Mail update", "Mail update"],
  ]);
  expect(await prisma.observation.findMany({ where: { userId } })).toMatchObject([
    { seenIn: [board.id] },
  ]);
  const windows = (appId: string) =>
    prisma.appJournal.findMany({
      where: { userId, appId },
      orderBy: { from: "asc" },
      select: { from: true, to: true, text: true },
    });
  expect(await windows(board.id)).toEqual([
    { from: date(0), to: date(1), text: "Board change" },
    { from: date(1), to: date(3), text: "Board change" },
  ]);
  expect(await windows(mail)).toEqual([
    { from: date(0), to: date(1), text: "" },
    { from: date(1), to: date(2), text: "Mail update" },
    { from: date(2), to: date(4), text: "Mail update" },
    { from: date(6), to: date(13), text: "Mail update" },
  ]);
  const kept = await prisma.appJournal.count({ where: { userId } });
  await f.night(
    async (r) => {
      const { windows, journal } = JSON.parse(r.prompt);
      if (windows) reviews.push(journal);
    },
    undefined,
    journalConnector(tools),
    date(44),
  );
  expect(reviews.at(-1)).toEqual([]);
  expect(await prisma.appJournal.count({ where: { userId } })).toBe(kept);
});

it("turning At night off erases journals and refuses a late write after a successful read", async () => {
  const f = await appNight("journal-off");
  const connector = journalConnector({ list_mail: f.seenIn[0]! });
  const results: unknown[] = [];
  await f.night(
    async (r) => {
      const { windows } = JSON.parse(r.prompt);
      if (!windows) return;
      const { app } = windows[0];
      await r.executeTool!("list_mail", {}, "read");
      results.push(await r.executeTool!("write_journal", { app, text: "Mail update" }, "save"));
      await f.toggle(false);
      results.push(await r.executeTool!("write_journal", { app, text: "Late edit" }, "late"));
    },
    undefined,
    connector,
  );
  expect(results).toMatchObject([{ ok: true }, { error: expect.any(String) }]);
  expect(await prisma.appJournal.count({ where: { userId: f.userId } })).toBe(0);
});

it("keeps app corrections with the original bot or person and refuses mixed audiences", async () => {
  const f = await appNight("audiences");
  const { userId, seenIn } = f;
  const other = await f.addBot("-other");
  const createdAt = new Date("2025-01-01");
  await prisma.memory.createMany({
    data: [
      { ...other.target, id: "peerfact", text: "A", createdAt },
      { userId, id: "userfact", text: "B", createdAt },
    ],
  });
  const correct = (content: string, ...replaces: string[]) =>
    writeInsight(prisma, f.target, new Date(), {
      content,
      replaces,
      about: "bot",
      seenIn,
      date: new Date("2025-02-01"),
    });
  expect(await correct("Mixed", "peerfact", "userfact")).toHaveProperty("error");
  await correct("C", "peerfact");
  await correct("D", "userfact");
  expect(
    await prisma.memory.findMany({ where: { userId, ...activeMemory }, orderBy: { text: "asc" } }),
  ).toMatchObject([
    { ...other.target, text: "C" },
    { userId, spaceId: null, botId: null, text: "D" },
  ]);
});

it("keeps deleted app facts withheld after confirmation or several chat corrections", async () => {
  const f = await appNight("withheld");
  const { userId, seenIn } = f;
  const store = new MarkdownMemoryStore(prisma);
  const say = async (text: string, id: string) =>
    store.save(
      {
        scope: "bot",
        botId: f.botId,
        text,
        sourceMessageId: (await f.send(text)).id,
        sourceThreadId: f.threadId,
        replaces: { id, botId: f.botId, personal: false, team: false, keepLevel: true },
      },
      { ...f.actor, operationId: "day", traceId: "test", signal: new AbortController().signal },
    );
  await prisma.memory.createMany({
    data: [
      { ...f.target, id: "confirm", text: "Same", seenIn },
      { ...f.target, id: "change", text: "First", seenIn },
    ],
  });
  const confirmed = await say("Same", "confirm");
  const corrected = await say("Last", (await say("Second", "change")).id);
  await deleteMemory(prisma, f.actor, confirmed.id);
  await deleteMemory(prisma, f.actor, corrected.id);
  await f.night();
  await f.night();
  const hidden = await prisma.memory.findMany({
    where: { userId, hiddenAt: { not: null } },
    orderBy: { text: "asc" },
  });
  expect(hidden).toMatchObject([{ text: "Last" }, { text: "Same", seenIn }]);
});

it("counts only visible observations and refreshes an identical one at the limit", async () => {
  const f = await appNight("limit");
  const { userId, seenIn } = f;
  await prisma.observation.createMany({
    data: Array.from({ length: 50 }, (_, i) => ({
      id: `cap${i}`,
      userId,
      text: `Signal ${i}`,
      seenIn: i === 0 ? ["missing"] : seenIn,
    })),
  });
  const record = (text: string, now: Date) => writeInsight(prisma, f.target, now, { text, seenIn });
  const first = new Date("2025-05-01"),
    last = new Date("2025-05-03");
  const result = await record("Last", first);
  expect(result).toHaveProperty("id");
  expect(await record("Last", last)).toEqual(result);
  expect(await record("Extra", last)).toHaveProperty("error");
  expect(await prisma.observation.findMany({ where: { userId, text: "Last" } })).toMatchObject([
    { firstSeenAt: first, lastSeenAt: last },
  ]);
});

async function channelRun(label: string) {
  const f = await fixture(label);
  const second = await f.addBot("-second");
  const { spaceId, userId } = f.actor;
  const memory = new MarkdownMemoryStore(prisma);
  const context = {
    ...f.actor,
    operationId: "channel",
    traceId: "test",
    signal: new AbortController().signal,
  };
  const makeChannel = () =>
    prisma.chatGroup.create({
      data: {
        userId,
        spaceId,
        name: "Print",
        people: { create: { userId } },
        members: { create: [{ botId: f.botId }, { botId: second.botId }] },
        thread: { create: { userId, spaceId } },
      },
      include: { thread: true },
    });
  const { id: groupId, thread } = await makeChannel();
  const text = "Print on blue paper";
  const task = await prisma.task.create({
    data: { ...f.target, threadId: thread!.id, prompt: text, status: "running" },
  });
  const run = await prisma.run.create({
    data: {
      ...f.target,
      threadId: thread!.id,
      taskId: task.id,
      status: "running",
      trigger: "user",
    },
  });
  const source = await createThreadMessage(prisma, {
    threadId: thread!.id,
    role: "user",
    feedBotId: f.botId,
    blocks: [{ kind: "text", text }],
  });
  const write = {
    scope: "group" as const,
    groupId,
    text,
    sourceThreadId: thread!.id,
    sourceMessageId: source.id,
  };
  const fromBot = { ...context, botId: f.botId, runId: run.id };
  return { f, second, memory, context, makeChannel, write, fromBot };
}

it("saves a channel decision while a bot is writing a message on the same thread", async () => {
  const { memory, write, fromBot } = await channelRun("concurrent");
  const threadId = write.sourceThreadId;
  const locked = Promise.withResolvers<void>();
  const message = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    locked.resolve();
    // Resume the bot only once the save is blocked on this transaction.
    await vi.waitFor(
      async () => {
        const waiting = await tx.$queryRaw`
        SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
        expect(waiting).not.toHaveLength(0);
      },
      { timeout: 3000 },
    );
    return createBotMessageInTransaction(tx, {
      threadId,
      botId: fromBot.botId,
      blocks: [{ kind: "text", text: "Agreed." }],
    });
  });
  const [sent, saved] = await Promise.all([
    message,
    locked.promise.then(() => memory.save(write, fromBot)),
  ]);
  expect(sent).toBeDefined();
  expect(saved.scope).toBe("group");
});

it("shares channel decisions across bots and members but never across audiences", async () => {
  const { f, second, memory, context, makeChannel, write, fromBot } = await channelRun("channel");
  const { spaceId, userId } = f.actor;
  const { groupId, text } = write;
  const deps = { prisma, memory };
  const peer = await fixture("guest");
  const guest = { ...peer.actor, spaceId };
  const outsider = (await fixture("outsider")).actor;
  const other = await makeChannel();
  const personal = await saveMemory(deps, f.actor, { spaceId, text: "Private draft" });
  const line = await memory.save(write, fromBot);
  expect(await prisma.memory.findUnique({ where: { id: line.id } })).toMatchObject({
    sourceMessageId: write.sourceMessageId,
    sourceThreadId: write.sourceThreadId,
    userId: null,
    botId: null,
    hiddenAt: expect.any(Date),
  });
  const twin = await saveMemory(deps, f.actor, { groupId: other.id, text });
  expect(twin.id).not.toBe(line.id);
  const list = (actor: typeof guest) => listGroupMemories(prisma, actor, groupId);
  const denied = async (actor: typeof guest, id = line.id) => {
    await expect(list(actor)).rejects.toThrow(IsolationError);
    await expect(saveMemory(deps, actor, { groupId, text })).rejects.toThrow(IsolationError);
    await expect(saveMemory(deps, actor, { groupId, id, text: "Changed" })).rejects.toThrow(
      IsolationError,
    );
    await expect(deleteGroupMemory(prisma, actor, { groupId, id })).rejects.toThrow(IsolationError);
  };
  await denied(outsider);
  await prisma.spaceMember.create({
    data: { id: "joined", organizationId, spaceId, userId: guest.userId, createdAt },
  });
  await denied(guest);
  const person = await prisma.chatGroupPerson.create({ data: { groupId, userId: guest.userId } });
  expect(await list(guest)).toMatchObject([{ id: line.id, scope: "group", text, canDelete: true }]);
  const prompt = await loadAgentMemoryContext(
    memory,
    { id: second.botId, userId },
    { ...context, ...guest },
    { personal: false, groupId, groupOnly: true },
  );
  expect(prompt).toContain("## This channel");
  expect(prompt).toContain(text);
  expect(prompt).not.toContain("Private draft");
  const replaces = {
    id: line.id,
    botId: f.botId,
    team: true,
    personal: "user" as const,
    keepLevel: true,
  };
  await expect(
    memory.save({ ...write, replaces: { ...replaces, id: personal.id } }, fromBot),
  ).rejects.toThrow("Memory not found");
  await expect(
    memory.save({ ...write, scope: "bot", botId: f.botId, replaces }, context),
  ).rejects.toThrow("Memory not found");
  await expect(
    saveMemory(deps, f.actor, { groupId: other.id, id: line.id, text: "Other" }),
  ).rejects.toThrow(IsolationError);
  expect(
    await writeNightMemory(
      prisma,
      { ...f.target, threadId: f.threadId, through: 1 },
      { content: "White paper", replaces: [line.id], because: (await f.send("White paper")).id },
    ),
  ).toHaveProperty("error");
  expect(JSON.stringify(await exportMemories(prisma, f.actor))).not.toContain(text);
  await prisma.run.update({ where: { id: fromBot.runId }, data: { status: "cancelled" } });
  await expect(memory.save(write, fromBot)).rejects.toThrow("Memory not found");
  await prisma.run.update({ where: { id: fromBot.runId }, data: { status: "running" } });
  await prisma.chatGroupMember.deleteMany({ where: { groupId, botId: f.botId } });
  await expect(memory.save(write, fromBot)).rejects.toThrow("Memory not found");
  const correction = await saveMemory(deps, guest, { groupId, id: line.id, text: "Cream paper" });
  await expect(
    saveMemory(deps, f.actor, { groupId, id: line.id, text: "White paper" }),
  ).rejects.toThrow(MemoryConflictError);
  await prisma.chatGroupPerson.delete({ where: { id: person.id } });
  await denied(guest, correction.id);
  await deleteGroupMemory(prisma, f.actor, { groupId, id: correction.id });
  expect(await list(f.actor)).toEqual([]);
  await prisma.chatGroup.delete({ where: { id: other.id } });
  expect(await prisma.memory.findUnique({ where: twin })).toBeNull();
});

async function channelNight(label: string) {
  const run = await channelRun(label);
  const { f, write, memory } = run;
  const { groupId, sourceThreadId: threadId } = write;
  const where = { id: f.userId };
  await prisma.user.update({ where, data: { primaryBotId: f.botId } });
  await f.toggle(true);
  const { sessionId } = await prisma.thread.findUniqueOrThrow({ where: { id: threadId } });
  const save = (text: string, id?: string) =>
    saveMemory({ prisma, memory }, f.actor, { groupId, text, id });
  return {
    ...run,
    groupId,
    threadId,
    sessionId,
    save,
    status: () => prisma.user.findUniqueOrThrow({ where }),
  };
}

it("reviews only public channel messages and requires a person's on-chain evidence for a decision", async () => {
  const { f, groupId, sessionId, threadId, save, write } = await channelNight("public");
  const peer = await fixture("Indigo");
  const privateMessage = await peer.send("Private conversation");
  await saveMemory({ prisma, memory: new MarkdownMemoryStore(prisma) }, f.actor, {
    spaceId: null,
    text: "Private memory",
  });
  const app = await prisma.mcpServer.create({
    data: {
      userId: f.userId,
      spaceId: f.actor.spaceId,
      name: "Mail",
      slug: "mail",
      transport: "sse",
    },
  });
  const old = await save("Old stock");
  const correction = await save("App correction", old.id);
  const date = new Date("2025-01-02");
  const message = (text: string, source = "app") => ({
    source,
    authorId: peer.userId,
    blocks: [{ kind: "text", text }],
  });
  await prisma.sessionEntry.createMany({
    data: [
      { id: "cut", type: "user.message", payload: message("Removed") },
      { id: "undo", type: "rewind", parentId: write.sourceMessageId, payload: {} },
      { id: "hook", type: "user.message", payload: message("External", "webhook") },
      { id: "sms", type: "user.message", payload: message("SMS", "channel") },
      {
        id: "recap",
        type: "run.recap",
        payload: {
          recap: {
            state: "available",
            facts: {
              version: 1,
              results: ["Hidden recap"],
              references: [],
            },
          },
        },
      },
      { id: "channel-tool", type: "tool.result", payload: message("Tool output") },
      { id: "bot", type: "assistant.text", payload: { ...message("Suggestion"), toPerson: true } },
      {
        id: "vote",
        type: "user.message",
        payload: {
          ...message("Use ochre ink", "card"),
          replyTo: { entryId: "bot", quote: "Suggestion" },
        },
      },
    ].map((entry, i) => ({ ...entry, sessionId, seq: i + 1, botId: f.botId, createdAt: date })),
  });
  const refusals: unknown[] = [];
  await f.night(
    async (r) => {
      if (!JSON.parse(r.prompt).channel) return;
      for (const because of ["hook", "sms", "bot", "cut", privateMessage.id])
        refusals.push(await r.executeTool!("remember", { content: "Invalid", because }, because));
      refusals.push(
        await r.executeTool!(
          "remember",
          { content: "Stale", because: "vote", replaces: [correction.id] },
          "stale",
        ),
      );
      await r.executeTool!("remember", { content: "Ochre ink", because: "vote" }, "save");
    },
    undefined,
    journalConnector({ list_mail: app.id }),
  );
  const [review, tidy, apps] = f.runs;
  expect(review?.tools.map((t) => t.name)).toEqual(["remember"]);
  expect(JSON.parse(review!.prompt)).toMatchObject({
    channel: "Print",
    messages: [
      { id: write.sourceMessageId },
      { id: "hook", author: "external" },
      { id: "sms", author: "external" },
      { id: "bot", author: "bot", name: "Studio" },
      { id: "vote", author: "person", name: "Indigo", quote: "Suggestion", replyTo: "bot" },
    ],
  });
  expect(review!.prompt).not.toMatch(/Private|Hidden recap|Tool output|Removed/);
  for (const run of [tidy, apps]) {
    expect(run?.prompt).toContain("Private memory");
    expect(run?.prompt).not.toMatch(/Ochre ink|App correction/);
  }
  expect(refusals).toEqual(Array(6).fill(expect.objectContaining({ error: expect.any(String) })));
  expect(
    await prisma.memory.findMany({
      where: { groupId, replacedById: null },
      orderBy: { createdAt: "asc" },
    }),
  ).toMatchObject([
    { text: "Ochre ink", createdAt: date, sourceThreadId: threadId, sourceMessageId: "vote" },
    { id: correction.id },
  ]);
});

async function fillChannel(sessionId: string) {
  await prisma.sessionEntry.createMany({
    data: Array.from({ length: 50 }, (_, i) => ({
      id: `${sessionId}-${i}`,
      sessionId,
      seq: i + 1,
      type: "user.message",
      payload: { source: "app", blocks: [{ kind: "text", text: `Post ${i}` }] },
    })),
  });
}

it.each(["left", "archived", "switched off"])(
  "refuses a channel write after the creator has %s",
  async (change) => {
    const { f, groupId, write, save, sessionId } = await channelNight(`${change}-during`);
    const deleted = await save("Deleted");
    await deleteGroupMemory(prisma, f.actor, { groupId, ...deleted });
    await fillChannel(sessionId);
    let result: unknown;
    await f.night(async (r) => {
      if (change === "switched off")
        await prisma.user.update({ where: { id: f.userId }, data: { dreamOn: false } });
      else if (change === "left") await prisma.chatGroupPerson.deleteMany({ where: { groupId } });
      else
        await prisma.chatGroup.update({ where: { id: groupId }, data: { archivedAt: new Date() } });
      result = await r.executeTool!(
        "remember",
        { content: write.text, because: write.sourceMessageId },
        "save",
      );
    });
    expect(result).toHaveProperty("error");
    expect(f.runs).toHaveLength(1);
    expect(await prisma.thread.findUniqueOrThrow({ where: { sessionId } })).toMatchObject({
      dreamedSeq: null,
    });
    expect(await prisma.memory.findMany({ where: { groupId } })).toMatchObject([deleted]);
  },
);

it("keeps a channel deletion out of use until a successful review, switch-off or expiry", async () => {
  const { f, memory, context, groupId, save, write, fromBot, status, makeChannel } =
    await channelNight("purge");
  const { id } = await memory.save(write, fromBot);
  const guest = await fixture("eraser");
  const { spaceId } = f.actor;
  const { userId } = guest;
  await prisma.spaceMember.create({
    data: { id: "eraser", organizationId, spaceId, userId, createdAt },
  });
  await prisma.chatGroupPerson.create({ data: { groupId, userId } });
  const remove = (id: string) =>
    deleteGroupMemory(prisma, { ...guest.actor, spaceId }, { groupId, id });
  const row = (id: string) => prisma.memory.findUnique({ where: { id } });
  await remove(id);
  expect(await row(id)).toMatchObject({ endedAt: expect.any(Date) });
  expect(await listGroupMemories(prisma, f.actor, groupId)).toEqual([]);
  expect(
    await loadAgentMemoryContext(memory, { id: f.botId, userId: f.userId }, context, {
      personal: false,
      groupId,
      groupOnly: true,
    }),
  ).toBeFalsy();
  expect(
    await searchMemory(
      prisma,
      { ...f.target, ownerId: f.userId, botIds: [f.botId], sharedBotIds: [] },
      "memory_read",
      { id },
    ),
  ).toHaveProperty("error");
  expect(await exportMemories(prisma, f.actor)).toEqual([]);
  await expect(save("Correction", id)).rejects.toThrow(IsolationError);
  const other = await makeChannel();
  const post = (threadId: string, text: string) =>
    createThreadMessage(prisma, {
      threadId,
      role: "user",
      feedBotId: f.botId,
      blocks: [{ kind: "text", text }],
    });
  await post(other.thread!.id, "Other decision");
  await f.night(async (r) => {
    if (JSON.parse(r.prompt).deleted.includes(write.text)) throw new Error("Interrupted");
  });
  expect((await status()).nightFailed).toBe(true);
  expect(await row(id)).not.toBeNull();
  expect(f.runs).toHaveLength(2);
  let future: unknown;
  await f.night(async (r) => {
    const next = await post(write.sourceThreadId, "Tomorrow");
    future = await r.executeTool!("remember", { content: "Too early", because: next.id }, "future");
  });
  expect(future).toHaveProperty("error");
  expect(f.runs).toHaveLength(3);
  expect(JSON.parse(f.runs[2]!.prompt)).toMatchObject({
    deleted: [write.text],
    memories: [],
    messages: [{ text: write.text }],
  });
  expect(await row(id)).toBeNull();
  await f.night();
  expect(JSON.parse(f.runs[3]!.prompt).messages).toMatchObject([{ text: "Tomorrow" }]);
  const disabled = await save("Disable");
  await remove(disabled.id);
  await f.toggle(false);
  expect(await row(disabled.id)).toBeNull();
  const hard = await save("Hard");
  await remove(hard.id);
  expect(await row(hard.id)).toBeNull();
  await f.toggle(true);
  const expired = await save("Expired");
  await remove(expired.id);
  await prisma.chatGroup.update({ where: { id: groupId }, data: { archivedAt: new Date() } });
  await scheduleMemoryNights({ prisma, jobs: f.jobs }, new Date(Date.now() + 31 * 86400000));
  expect(await row(expired.id)).toBeNull();
});

it("leaves other creators’ channels and local-only channels out of remote review", async () => {
  const { f, second, groupId, makeChannel } = await channelNight("eligibility");
  const peer = await fixture("host");
  const other = await makeChannel();
  await prisma.chatGroup.update({
    where: { id: other.id },
    data: { userId: peer.userId, people: { create: { userId: peer.userId } } },
  });
  await createThreadMessage(prisma, {
    threadId: other.thread!.id,
    role: "user",
    feedBotId: f.botId,
    blocks: [{ kind: "text", text: "Other host" }],
  });
  await prisma.chatGroupMember.deleteMany({ where: { groupId, botId: f.botId } });
  await prisma.bot.update({
    where: { id: second.botId },
    data: { modelProvider: "local", modelId: "fixture" },
  });
  await f.night();
  expect(f.runs).toHaveLength(0);
  signedOutOfCodex(f.runtime);
  await prisma.bot.update({
    where: { id: f.botId },
    data: { modelProvider: "codex", modelId: "gpt-6-sol" },
  });
  await prisma.user.update({
    where: { id: f.userId },
    data: { nightModelProvider: "claude-code", nightModelId: "sonnet" },
  });
  await f.night();
  expect(f.runs).toHaveLength(0);
  await prisma.chatGroupMember.create({ data: { groupId, botId: f.botId } });
  await f.night();
  expect(f.runs).toHaveLength(1);
  expect(f.runs[0]!.prompt).toContain("Print on blue paper");
});

it("shows deleted correction histories in every batch and retains late deletions", async () => {
  const { f, sessionId, groupId, save } = await channelNight("history");
  await fillChannel(sessionId);
  const blue = await save("Blue paper");
  const red = await save("Red paper", blue.id);
  const green = await save("Green paper", red.id);
  const late = await save("Black ink");
  await deleteGroupMemory(prisma, f.actor, { groupId, ...green });
  await f.night(async () => {
    if (f.runs.length === 1) await deleteGroupMemory(prisma, f.actor, { groupId, ...late });
  });
  const [first, second] = f.runs.map((r) => JSON.parse(r.prompt));
  expect.soft(first.deleted.sort()).toEqual(["Blue paper", "Green paper", "Red paper"]);
  expect
    .soft(second.deleted.sort())
    .toEqual(["Black ink", "Blue paper", "Green paper", "Red paper"]);
  expect(await prisma.memory.findMany({ where: { groupId } })).toMatchObject([late]);
});

it("keeps the newest confirmation when a channel fact is saved again", async () => {
  const { f, save, write, sessionId, threadId } = await channelNight("reconfirm");
  const existing = await save(write.text);
  await prisma.memory.update({ where: existing, data: { createdAt: new Date("2025-01-01") } });
  const latest = new Date("2025-03-01");
  await prisma.sessionEntry.update({
    where: { id: write.sourceMessageId },
    data: { createdAt: new Date("2025-02-01") },
  });
  await prisma.sessionEntry.create({
    data: {
      id: "confirmation",
      sessionId,
      seq: 1,
      type: "user.message",
      createdAt: latest,
      payload: { source: "app", blocks: [{ kind: "text", text: write.text }] },
    },
  });
  await f.night(async (r) => {
    for (const because of ["confirmation", write.sourceMessageId])
      await r.executeTool!("remember", { content: write.text, because }, because);
  });
  expect(await prisma.memory.findUniqueOrThrow({ where: existing })).toMatchObject({
    createdAt: latest,
    sourceMessageId: "confirmation",
    sourceThreadId: threadId,
  });
});

it("carries a public question across nights without exposing a hidden peer reply", async () => {
  const { f, sessionId, fromBot } = await channelNight("overnight");
  await prisma.run.update({ where: { id: fromBot.runId }, data: { trigger: "bot_message" } });
  const post = (text: string) => ({ source: "app", blocks: [{ kind: "text", text }] });
  await prisma.sessionEntry.createMany({
    data: [
      {
        id: "cover",
        sessionId,
        seq: 1,
        type: "user.message",
        payload: post("Print the cover in red?"),
      },
      {
        id: "internal",
        sessionId,
        seq: 2,
        type: "assistant.text",
        runId: fromBot.runId,
        botId: f.botId,
        payload: post("Private peer reply"),
      },
    ],
  });
  await f.night();
  await prisma.sessionEntry.create({
    data: {
      id: "approval",
      sessionId,
      seq: 3,
      type: "user.message",
      payload: post("Yes, go for it."),
    },
  });
  await f.night();
  for (const r of f.runs) expect(r.prompt).not.toContain("Private peer reply");
  expect(JSON.parse(f.runs[1]!.prompt)).toMatchObject({
    alreadyRead: [
      { text: "Print on blue paper" },
      { id: "cover", text: "Print the cover in red?" },
    ],
    messages: [{ id: "approval", text: "Yes, go for it." }],
  });
});
