import type { AgentRuntime } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { searchMemory } from "./memory-search.js";
import { recall } from "./recall.js";
import { recallScope } from "./recall-scope.js";
import { ScriptedAgentRuntime } from "./scripted-runtime.js";
import { EncryptedSecretStore } from "./secrets.js";

const context = {
  userId: "person",
  spaceId: "home",
  traceId: "trace",
  operationId: "run",
  signal: new AbortController().signal,
};
const secretStore = new EncryptedSecretStore("fixture");
let prisma: PrismaClient;
let close: () => Promise<void>;
const deps = () => ({ prisma, secretStore });
const bot = { id: "main", userId: context.userId };
const scope = (primary = false) => recallScope(deps(), context, bot, primary);
const stamp = (day: number) => new Date(Date.UTC(2025, 0, day));

beforeAll(async () => {
  ({ prisma, close } = await openPgliteDatabase());
  const createdAt = stamp(1);
  const organizationId = "org";
  await prisma.organization.create({
    data: { id: organizationId, name: "Test", slug: "test", createdAt },
  });
  for (const id of ["person", "other"]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@example.test` } });
    await prisma.member.create({
      data: { id, userId: id, organizationId, role: "member", createdAt },
    });
  }
  for (const spaceId of ["home", "work", "left", "auto"]) {
    await prisma.space.create({ data: { id: spaceId, name: spaceId, organizationId } });
    if (spaceId !== "left")
      await prisma.spaceMember.create({
        data: {
          id: spaceId,
          userId: "person",
          spaceId,
          organizationId,
          role: "member",
          createdAt,
          modelAuto: spaceId === "auto",
        },
      });
  }
  const key = await secretStore.put(
    JSON.stringify({ kind: "openai_compatible", baseUrl: "http://127.0.0.1" }),
    context,
  );
  await prisma.secret.create({ data: { ...key, kind: "model", userId: "person" } });
  const credential = await prisma.userModelCredential.create({
    data: {
      userId: "person",
      secretId: key.id,
      provider: "openai-compatible",
      label: "Test",
    },
  });
  await prisma.spaceModelCategory.create({
    data: {
      spaceId: "auto",
      userId: "person",
      credentialId: credential.id,
      category: "fast",
      modelId: "custom",
    },
  });
  for (const [id, spaceId, userId] of [
    ["main", "home", "person"],
    ["second", "work", "person"],
    ["removed", "left", "person"],
    ["shared", "home", "other"],
    ["archived", "home", "person"],
    ["local", "home", "person"],
    ["automatic", "auto", "person"],
  ] as const) {
    await prisma.bot.create({
      data: {
        id,
        userId,
        spaceId,
        name: id,
        color: "blue",
        visibility: id === "shared" ? "space" : "private",
        archivedAt: id === "archived" ? createdAt : null,
        ...(id === "local" ? { modelProvider: "local", modelId: "small" } : {}),
      },
    });
    await prisma.thread.create({ data: { id, userId, spaceId, botId: id } });
  }
  await prisma.chatGroup.create({
    data: { id: "group", userId: "person", spaceId: "home", name: "Test" },
  });
  await prisma.thread.createMany({
    data: [
      { id: "group", spaceId: "home", groupId: "group", userId: "person" },
      { id: "member", spaceId: "home", memberBotId: "shared", userId: "person" },
    ],
  });
  for (const { id, sessionId } of await prisma.thread.findMany()) {
    const message = (seq: number, entry: string, text: string, source = "app") => ({
      id: entry,
      sessionId,
      seq,
      createdAt: stamp(seq),
      type: "user.message",
      payload: { source, blocks: [{ kind: "text", text }] },
    });
    if (id !== "main") {
      await prisma.sessionEntry.create({ data: message(1, id, "sample") });
      continue;
    }
    const fields = {
      spaceId: "home",
      userId: "person",
      botId: id,
      threadId: id,
      status: "completed",
    };
    const task = await prisma.task.create({ data: { ...fields, prompt: "Test" } });
    const run = await prisma.run.create({
      data: { ...fields, taskId: task.id, trigger: "bot_message" },
    });
    await prisma.sessionEntry.createMany({
      data: [
        message(1, "cleared", "sample"),
        { id: "clear", sessionId, seq: 2, type: "clear", payload: {} },
        message(3, "kept", 'sample\n"Café"\nback\\b'),
        message(4, "rewound", "sample"),
        { id: "cut", sessionId, seq: 5, type: "rewind", parentId: "kept", payload: {} },
        { ...message(6, "hidden", "sample"), type: "assistant.text", runId: run.id },
        { ...message(7, "reply", "sample"), type: "bot.text", botId: id },
        message(8, "channel", "sample", "channel"),
        message(9, "later", "sample changed"),
      ],
    });
  }
  const userId = "person",
    spaceId = "home",
    botId = "main",
    text = "sample";
  await prisma.memory.createMany({
    data: [
      { id: "global", userId, text },
      { id: "space", userId, spaceId, text },
      { id: "current", userId, spaceId, botId, text },
      { id: "team", spaceId, botId, text },
      { id: "foreign", userId: "other", spaceId, botId, text },
      { id: "work", userId, spaceId: "work", text },
      { id: "old", userId, spaceId, botId, text, replacedById: "current" },
      { id: "mine", userId, spaceId, botId: "shared", text },
      { id: "theirs", userId: "other", spaceId, botId: "shared", text },
    ],
  });
  const note = { content: text, path: "note.md", spaceId, userId, scope: "bot" };
  await prisma.memoryDocument.createMany({
    data: [
      { ...note, id: "note", botId },
      { ...note, id: "outside", scope: "user", spaceId: "work" },
      { ...note, id: "team-note", botId: "shared", scope: "team", userId: "other" },
      { ...note, id: "private-note", botId: "shared", userId: "other" },
    ],
  });
});
afterAll(() => close());

async function grepIds(access: Awaited<ReturnType<typeof scope>>, args = {}) {
  const result = await searchMemory(prisma, access, "memory_grep", {
    in: "all",
    pattern: "sample",
    limit: 20,
    ...args,
  });
  if (!("lines" in result)) throw new Error(result.error);
  return result.lines.map((line) => line.id).sort();
}

it("widens only conversation access for a primary bot, honoring membership, local routes and history cuts", async () => {
  const own = ["channel", "current", "global", "kept", "later", "note", "reply", "space", "team"];
  expect(await grepIds(await scope())).toEqual(own);
  const primary = await scope(true);
  expect(await grepIds(primary)).toEqual([...own, "second"].sort());
  expect(await grepIds(primary, { from: "person", bot: "Main" })).toEqual(["kept", "later"]);
  for (const id of [
    "shared",
    "member",
    "removed",
    "archived",
    "automatic",
    "local",
    "group",
    "cleared",
    "rewound",
    "hidden",
    "foreign",
    "old",
    "outside",
  ]) {
    expect(await searchMemory(prisma, primary, "memory_read", { id }), id).toEqual({
      error: "Source not found.",
    });
  }
  expect(
    await searchMemory(prisma, primary, "memory_read", { id: "kept", context: 1 }),
  ).toMatchObject({ sources: [{ id: "kept" }, { id: "reply" }] });
});

it("keeps a shared bot on the member's thread and memory, plus space and team", async () => {
  const access = await recallScope(deps(), context, { id: "shared", userId: "other" }, false);
  expect(await grepIds(access)).toEqual(["member", "mine", "space", "team-note"]);
});

it("matches actual lines, preserves escaped backslashes and paginates by date", async () => {
  const access = await scope();
  const grep = (pattern: string, options = {}) =>
    searchMemory(prisma, access, "memory_grep", { pattern, in: "conversations", ...options });
  expect(await grep('^"\\bcaf\\B[eé]\\b"$')).toMatchObject({
    lines: [{ excerpt: '"Café"' }],
    more: false,
  });
  expect(await grep('^"cafe"$')).toEqual({ lines: [], more: false });
  expect(await grep("back\\\\b")).toMatchObject({ lines: [{ id: "kept" }] });
  expect(await grep("sample", { limit: 1, from: "person" })).toMatchObject({
    lines: [{ id: "later" }],
    more: true,
  });
  expect(await grep("sample", { before: "2025-01-09", after: "2025-01-07" })).toMatchObject({
    lines: [{ id: "channel" }],
    more: false,
  });
  for (const [pattern, reason] of [
    ["\\p{L}", "Unicode"],
    ["(?<word>x)", "Named"],
    ["[", "regex"],
    ["x".repeat(257), "256"],
  ]) {
    expect(await grep(pattern!)).toEqual({ error: expect.stringContaining(reason!) });
  }
});

const usage = {
  type: "usage",
  provider: "test",
  model: "small",
  inputTokens: 7,
  outputTokens: 2,
} as const;
function run(
  cli: boolean,
  script: AgentRuntime["run"],
  allowed = () => true,
  secrets: string[] = [],
) {
  const runtime = new ScriptedAgentRuntime();
  runtime.run = script;
  const billed = vi.fn(async () => {});
  const result = recall(
    deps(),
    context,
    {
      runtime,
      cli,
      usage: billed,
      allowed,
      model: { provider: "test", id: "small" },
      secrets,
      threadId: "main",
      botId: "main",
      ownerId: "person",
      primary: false,
    },
    "What changed?",
  );
  return { result, billed };
}

it("runs the CLI with only the search tools and copies the cited excerpt from the read", async () => {
  const { result, billed } = run(true, async function* (request) {
    expect(request.tools.map((tool) => tool.name).sort()).toEqual(["memory_grep", "memory_read"]);
    const matches = await request.executeTool!(
      "memory_grep",
      { pattern: "changed", in: "all" },
      "1",
    );
    expect(matches).toMatchObject({ lines: [{ id: "later" }] });
    await request.executeTool!("memory_read", { id: "later" }, "2");
    yield usage;
    yield {
      type: "done",
      text: JSON.stringify({ answer: "Changed", sources: ["unknown", "later"] }),
    };
  });
  expect(await result).toEqual({
    answer: "Changed",
    sources: [
      {
        id: "later",
        at: stamp(9).toISOString(),
        author: "person (main)",
        excerpt: "sample changed",
      },
    ],
  });
  expect(billed).toHaveBeenCalledWith(usage);
});

it("passes each result to the next schema call and rejects a citation seen only in grep", async () => {
  const { result, billed } = run(false, async function* (request) {
    expect(request.tools).toEqual([]);
    const { history } = JSON.parse(request.prompt);
    const action = history.length
      ? { name: "finish", value: { answer: "Unverified", sources: ["later"] } }
      : { name: "memory_grep", value: { in: "all", pattern: "changed" } };
    expect(request.answer?.schemas.some((s) => s.name === action.name)).toBe(true);
    if (history.length) expect(history[0].result.lines).toMatchObject([{ id: "later" }]);
    yield usage;
    yield { type: "done", answer: action };
  });
  expect(await result).toEqual({ answer: expect.stringMatching(/incomplete/i), sources: [] });
  expect(billed).toHaveBeenCalledTimes(2);
});

it("returns read evidence at the turn limit even when the model keeps searching", async () => {
  const logger = getLogger();
  const sink = createTestSink();
  installLogger(createLogger({ service: "test", sinks: [sink] }));
  onTestFinished(() => installLogger(logger));
  const { result, billed } = run(false, async function* () {
    yield usage;
    yield { type: "done", answer: { name: "memory_read", value: { id: "current" } } };
  });
  expect(await result).toMatchObject({ sources: [{ id: "current", excerpt: "sample" }] });
  expect(billed).toHaveBeenCalledTimes(8);
  expect(sink.events).toContainEqual(
    expect.objectContaining({
      message: "agent.recall.completed",
      durationMs: expect.any(Number),
      toolCalls: 7,
      partial: true,
    }),
  );
});

it("returns the evidence already read if the CLI hits its deadline", async () => {
  const deadline = new AbortController();
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  try {
    const { result } = run(true, async function* (request) {
      await request.executeTool!("memory_read", { id: "kept" }, "1");
      deadline.abort();
      yield { type: "done", text: '{"answer":"late","sources":[]}' };
    });
    expect(await result).toMatchObject({ sources: [{ id: "kept" }] });
  } finally {
    timer.mockRestore();
  }
});

it("brings a match deep in a long note into the read and the final citation", async () => {
  await prisma.memoryDocument.create({
    data: {
      id: "long",
      userId: "person",
      spaceId: "home",
      scope: "user",
      path: "log.md",
      content: `${"entry ".repeat(1200)}turquoise heron`,
    },
  });
  const { result } = run(false, async function* (request) {
    const { history } = JSON.parse(request.prompt);
    const line = history[0]?.result.lines[0];
    const source = history[1]?.result.sources[0];
    const answer = !line
      ? { name: "memory_grep", value: { in: "notes", pattern: "heron" } }
      : !source
        ? { name: "memory_read", value: { id: line.id } }
        : { name: "finish", value: { answer: "Heron", sources: [source.id] } };
    yield { type: "done", answer };
  });
  expect(await result).toMatchObject({
    answer: "Heron",
    sources: [{ id: "long", excerpt: expect.stringContaining("turquoise heron") }],
  });
});

it("withholds the result and refuses new reads if outside steering arrives during recall", async () => {
  let allowed = true;
  let later: unknown;
  const { result } = run(
    true,
    async function* (request) {
      await request.executeTool!("memory_read", { id: "kept" }, "1");
      allowed = false;
      later = await request.executeTool!("memory_read", { id: "later" }, "2");
      yield { type: "done", text: '{"answer":"private","sources":["kept"]}' };
    },
    () => allowed,
  );
  expect(await result).toEqual({ error: expect.stringContaining("unavailable") });
  expect(later).toEqual({ error: expect.stringContaining("unavailable") });
});

it("masks known secrets in the model answer and the server's copy of the excerpt", async () => {
  const { result } = run(
    false,
    async function* (request) {
      const { history } = JSON.parse(request.prompt);
      if (history.length) expect(history[0].result.sources[0].excerpt).not.toContain("changed");
      yield {
        type: "done",
        answer: history.length
          ? { name: "finish", value: { answer: "It changed", sources: ["later"] } }
          : { name: "memory_read", value: { id: "later" } },
      };
    },
    undefined,
    ["changed"],
  );
  expect(await result).toMatchObject({
    answer: "It [redacted]",
    sources: [{ id: "later", excerpt: "sample [redacted]" }],
  });
});
