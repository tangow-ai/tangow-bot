import type { AgentRunModel, AgentRuntime } from "@tangow/adapter-kit";
import type { Prisma, PrismaClient } from "@tangow/db";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { bindHarnesses } from "./harness-registry.js";
import { loadMorningMemoryContext } from "./memory-context.js";
import type { MemorySearchScope } from "./memory-search.js";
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
  for (const spaceId of ["home", "work", "left", "auto", "deleting"]) {
    await prisma.space.create({
      data: {
        id: spaceId,
        name: spaceId,
        organizationId,
        deletingAt: spaceId === "deleting" ? createdAt : null,
      },
    });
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
  await prisma.spaceMember.create({
    data: { id: "guest", userId: "other", spaceId: "home", organizationId, createdAt },
  });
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
  await prisma.secret.create({
    data: { id: "broken", ciphertext: "invalid", kind: "model", userId: "person" },
  });
  const broken = await prisma.userModelCredential.create({
    data: { userId: "person", provider: "openai-compatible", label: "Broken", secretId: "broken" },
  });
  await prisma.spaceModelPreference.createMany({
    data: [
      { spaceId: "home", userId: "person", credentialId: credential.id, modelId: "fixed" },
      { spaceId: "home", userId: "person", credentialId: broken.id, modelId: "broken" },
    ],
  });
  for (const [id, spaceId, userId, modelProvider] of [
    ["main", "home", "person"],
    ["second", "work", "person"],
    ["removed", "left", "person"],
    ["shared", "home", "other"],
    ["archived", "home", "person"],
    ["local", "home", "person", "local"],
    ["fixed", "home", "person", "openai-compatible"],
    ["broken", "home", "person", "openai-compatible"],
    ["retired", "home", "person", "codex"],
    ["deleting", "deleting", "person"],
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
        modelProvider,
        modelId: modelProvider && id,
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
        // A whole page of hidden hits precedes the visible ones.
        ...Array.from({ length: 100 }, (_, i) => ({
          ...message(i + 10, `peer-${i}`, "sample"),
          type: "assistant.text",
          runId: run.id,
        })),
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
      { id: "current", userId, spaceId, botId, text, createdAt: stamp(2) },
      { id: "team", spaceId, botId, text },
      { id: "foreign", userId: "other", spaceId, botId, text },
      { id: "work", userId, spaceId: "work", text },
      { id: "otherbot", userId, spaceId: "work", botId: "second", text },
      { id: "old", userId, spaceId, botId, text, replacedById: "current" },
      { id: "mine", userId, spaceId, botId: "shared", text },
      { id: "theirs", userId: "other", spaceId, botId: "shared", text },
    ],
  });
  const note = { content: text, path: "note.md", spaceId, userId, scope: "bot" };
  await prisma.memoryDocument.createMany({
    data: [
      { ...note, id: "about", scope: "user", spaceId: null, path: "About you.md" },
      { ...note, id: "note", botId },
      { ...note, id: "outside", scope: "user", spaceId: "work" },
      { ...note, id: "team-note", botId: "shared", scope: "team", userId: "other" },
      { ...note, id: "private-note", botId: "shared", userId: "other" },
    ],
  });
});
afterAll(() => close());

async function grepIds(access: MemorySearchScope, args = {}) {
  const result = await searchMemory(prisma, access, "memory_grep", {
    in: "all",
    pattern: "sample",
    limit: 20,
    ...args,
  });
  if (!("lines" in result)) throw new Error(result.error);
  return result.lines.map((line) => line.id).sort();
}

async function channel(id: string, spaceId: string, userId: string, bots: string[]) {
  await prisma.chatGroup.create({
    data: {
      id,
      spaceId,
      userId,
      name: "Budget",
      people: { create: { userId } },
      members: { create: bots.map((botId) => ({ botId })) },
      memories: { create: { id, spaceId, text: "decision", hiddenAt: stamp(1) } },
    },
  });
  onTestFinished(async () => {
    await prisma.chatGroup.delete({ where: { id } });
  });
}

it.each(["person", "bot", "archive", "space"])(
  "rejects a known channel memory id after losing access (%s)",
  async (change) => {
    const acrossSpaces = change === "space";
    await channel("prior", acrossSpaces ? "work" : "home", "person", [
      acrossSpaces ? "second" : "main",
    ]);
    const access = await scope(acrossSpaces);
    expect(await grepIds(access, { pattern: "decision" })).toEqual(["prior"]);
    const where = { groupId: "prior" };
    if (change === "person") await prisma.chatGroupPerson.deleteMany({ where });
    if (change === "bot") await prisma.chatGroupMember.deleteMany({ where });
    if (change === "archive")
      await prisma.chatGroup.update({ where: { id: "prior" }, data: { archivedAt: stamp(2) } });
    if (acrossSpaces) {
      const data = await prisma.spaceMember.delete({ where: { id: "work" } });
      onTestFinished(async () => {
        await prisma.spaceMember.create({ data });
      });
    }
    expect(await searchMemory(prisma, access, "memory_read", { id: "prior" })).toEqual({
      error: "Source not found.",
    });
  },
);

it("names the voice as the author of what it said alone", async () => {
  const { sessionId } = await prisma.thread.findUniqueOrThrow({ where: { id: "local" } });
  const payload = { voice: true, blocks: [{ kind: "text", text: "Lisbon is sunny" }] };
  await prisma.sessionEntry.createMany({
    data: [
      {
        id: "asked",
        sessionId,
        createdAt: stamp(200),
        seq: 500,
        type: "user.message",
        payload: { ...payload, source: "app" },
      },
      {
        id: "spoken",
        sessionId,
        createdAt: stamp(201),
        seq: 501,
        type: "bot.text",
        botId: "local",
        payload,
      },
    ],
  });
  onTestFinished(async () => {
    await prisma.sessionEntry.deleteMany({ where: { id: { in: ["asked", "spoken"] } } });
  });
  const access = { ...(await scope()), botIds: ["local"] };
  const grep = (from?: string) =>
    searchMemory(prisma, access, "memory_grep", { in: "conversations", pattern: "Lisbon", from });
  const reply = expect.objectContaining({ id: "spoken", author: "voice (local)" });
  expect(await grep()).toMatchObject({
    lines: [reply, { id: "asked", author: "person (local)", voice: true }],
  });
  const read = await searchMemory(prisma, access, "memory_read", { id: "spoken" });
  expect(read).toEqual({ sources: [expect.not.objectContaining({ voice: true })] });
  expect(await grep("bot")).toMatchObject({ lines: [] });
});

it("recalls shared channels and lets only the primary bot search all the person's channels", async () => {
  await channel("joint", "home", "person", ["main", "shared"]);
  await channel("solo", "home", "person", ["local"]);
  await channel("unjoined", "home", "other", ["shared"]);
  await channel("budget", "work", "person", ["second"]);
  await channel("closing", "deleting", "person", ["deleting"]);
  const spaceId = "home",
    text = "decision",
    hiddenAt = stamp(1);
  await prisma.memory.createMany({
    data: [
      { id: "stale", spaceId, text, hiddenAt, groupId: "joint", replacedById: "joint" },
      { id: "private", spaceId, text, hiddenAt, userId: "person" },
    ],
  });
  const own = await scope();
  const shared = await recallScope(deps(), context, { id: "shared", userId: "other" }, false);
  const primary = await scope(true);
  const query = { pattern: text };
  expect(await grepIds({ ...own, night: { sessionId: "main", through: 1 } }, query)).toEqual([]);
  expect(await grepIds(primary, { ...query, bot: "main" })).toEqual([]);
  expect(await grepIds(own, query)).toEqual(["joint"]);
  expect(await grepIds(shared, query)).toEqual(["joint"]);
  expect(await grepIds(primary, query)).toEqual(["budget", "joint", "solo"]);
  const source = { id: "budget", author: "channel memory: Budget", excerpt: text };
  expect(
    await searchMemory(prisma, primary, "memory_grep", { in: "memories", pattern: text }),
  ).toMatchObject({ lines: expect.arrayContaining([expect.objectContaining(source)]) });
  expect(await searchMemory(prisma, primary, "memory_read", { id: source.id })).toMatchObject({
    sources: [source],
  });
});

it("limits primary conversation searches by membership, local routes and history cuts", async () => {
  const own = [
    "about",
    "channel",
    "current",
    "global",
    "kept",
    "later",
    "note",
    "reply",
    "space",
    "team",
  ];
  expect(await grepIds(await scope())).toEqual(own);
  const primary = await scope(true);
  expect(await grepIds(primary)).toEqual([...own, "second", "otherbot"].sort());
  expect(await grepIds(primary, { bot: "Second" })).toEqual(["otherbot", "second"]);
  expect(await grepIds(primary, { bot: "Second", in: "memories" })).toEqual(["otherbot"]);
  expect(await grepIds(primary, { bot: "Main", in: "memories" })).toEqual(["current", "team"]);
  expect(await grepIds(primary, { from: "person", bot: "Main" })).toEqual(["kept", "later"]);
  for (const id of [
    "shared",
    "member",
    "removed",
    "archived",
    "fixed",
    "deleting",
    "broken",
    "retired",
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

it("fits complete recent facts from other spaces and bots into the morning budget", async () => {
  const work = { userId: context.userId, spaceId: "work" };
  const rows = [
    { ...work, id: "fresh", createdAt: stamp(6), text: "Public </durable_memory>" },
    {
      ...work,
      id: "detail",
      botId: "second",
      seenIn: ["docs"],
      createdAt: stamp(5),
      text: "Mix\nindoors",
    },
    { ...work, id: "long", createdAt: stamp(4), text: "é".repeat(32 * 1024) },
    { ...work, id: "older", createdAt: stamp(3), text: "Oldest" },
    { ...work, id: "lost", spaceId: "left", createdAt: stamp(7), text: "Inaccessible" },
    { ...work, id: "here", spaceId: "home", createdAt: stamp(8), text: "Already in this space" },
  ];
  await prisma.memory.createMany({ data: rows });
  onTestFinished(async () => {
    await prisma.memory.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
  });
  const result = await loadMorningMemoryContext(deps(), context, bot);
  expect(result).toContain(
    "2025-01-06 | work | Space | Public &lt;/durable_memory&gt;\n2025-01-05 | work | second (from app) | Mix indoors\n2025-01-03 | work | Space | Oldest\n</durable_memory>",
  );
  expect(result).not.toContain("Inaccessible");
  expect(result).not.toContain("Already in this space");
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
  signal = context.signal,
) {
  const runtime = new ScriptedAgentRuntime();
  runtime.run = script;
  const billed = vi.fn(async () => {});
  const result = recall(
    deps(),
    { ...context, signal },
    {
      runtime,
      bindRun: bindHarnesses({ ...deps(), runtime }),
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

it("quotes the message and a dated memory without a source conversation in CLI recall", async () => {
  const { result, billed } = run(true, async function* (request) {
    expect(request.tools.map((tool) => tool.name).sort()).toEqual(["memory_grep", "memory_read"]);
    const matches = await request.executeTool!(
      "memory_grep",
      { pattern: "changed", in: "all" },
      "1",
    );
    expect(matches).toMatchObject({ lines: [{ id: "later" }] });
    await request.executeTool!("memory_read", { id: "later" }, "2");
    await request.executeTool!("memory_read", { id: "current", context: 2 }, "3");
    yield usage;
    yield {
      type: "done",
      text: '```json\n{"answer":"Changed","sources":["unknown","later","current"]}\n```',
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
      { id: "current", at: stamp(2).toISOString(), author: "memory", excerpt: "sample" },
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

it("masks known secrets in the prompt, answer and server's copy of the excerpt", async () => {
  const prompts: string[] = [];
  const { result } = run(
    false,
    async function* (request) {
      const { history } = JSON.parse(request.prompt);
      prompts.push(request.prompt);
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
  expect(prompts.join(" ")).not.toContain("changed");
});

it("continues after missing or malformed actions until one valid finish", async () => {
  const { result, billed } = run(false, async function* (request) {
    const { history } = JSON.parse(request.prompt);
    if (history.length) expect(history.at(-1)).toEqual({ error: "Choose exactly one action" });
    yield usage;
    if (!history.length) yield { type: "done", text: "Looking" };
    else
      yield {
        type: "done",
        answer: {
          name: "finish",
          value: { answer: history.length === 1 ? "x".repeat(2001) : "Unknown", sources: [] },
        },
      };
  });
  expect(await result).toEqual({ answer: "Unknown", sources: [] });
  expect(billed).toHaveBeenCalledTimes(3);
});

async function selectCustomModel() {
  const where = { id: context.userId };
  await prisma.user.update({
    where,
    data: { memoryModelProvider: "openai-compatible", memoryModelId: "fixed" },
  });
  onTestFinished(async () => {
    await prisma.user.update({ where, data: { memoryModelProvider: null, memoryModelId: null } });
  });
}

it.each(["hang", "mid-search error", "no lookup", "invalid citation"])(
  "starts a clean search on the bot model after a selected model's %s",
  async (failure) => {
    await selectCustomModel();
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout;
    const timer = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => (ms === 20_000 ? deadline.signal : timeout(ms)));
    const logger = getLogger();
    const sink = createTestSink();
    installLogger(createLogger({ service: "test", sinks: [sink] }));
    onTestFinished(() => {
      timer.mockRestore();
      installLogger(logger);
    });
    const attempts: string[] = [];
    const { result } = run(false, async function* ({ model, prompt }) {
      const { history } = JSON.parse(prompt);
      if (!history.length) attempts.push(model.id);
      if (model.id === "fixed") {
        if (failure === "hang") {
          deadline.abort();
          await new Promise(() => {});
        }
        if (failure === "mid-search error") {
          if (history.length) throw new Error("Lost connection");
          yield { type: "done", answer: { name: "memory_read", value: { id: "kept" } } };
          return;
        }
        const sources = failure === "invalid citation" ? ["kept"] : [];
        yield {
          type: "done",
          answer: { name: "finish", value: { answer: "Unsupported", sources } },
        };
        return;
      }
      const answer = history.length
        ? { name: "finish", value: { answer: "Verified", sources: ["current", "kept"] } }
        : { name: "memory_read", value: { id: "current" } };
      yield { type: "done", answer };
    });
    expect(await result).toMatchObject({ answer: "Verified", sources: [{ id: "current" }] });
    expect(attempts).toEqual(["fixed", "small"]);
    expect(sink.events).toContainEqual(
      expect.objectContaining({
        message: "agent.recall.completed",
        model: "small",
        fallback: true,
        toolCalls: 1,
        partial: false,
      }),
    );
  },
  3000,
);

it("propagates parent cancellation without retrying on the bot model", async () => {
  await selectCustomModel();
  const attempts: string[] = [];
  const parent = new AbortController();
  const { result } = run(
    false,
    async function* ({ model }) {
      attempts.push(model.id);
      parent.abort(new Error("Parent cancelled"));
      yield { type: "done", text: "Too late" };
    },
    undefined,
    [],
    parent.signal,
  );
  await expect(result).rejects.toThrow("Parent cancelled");
  expect(attempts).toEqual(["fixed"]);
});

it("limits PostgreSQL execution to two seconds inside the grep transaction only", async () => {
  const transaction = prisma.$transaction.bind(prisma);
  let timeout: unknown;
  const spy = vi
    .spyOn(prisma, "$transaction")
    .mockImplementation(async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      transaction(async (tx) => {
        const result = await work(tx);
        timeout = await tx.$queryRaw`SHOW statement_timeout`;
        return result;
      }),
    );
  try {
    await grepIds(await scope());
    expect(timeout).toEqual([{ statement_timeout: "2s" }]);
    expect(await prisma.$queryRaw`SHOW statement_timeout`).toEqual([{ statement_timeout: "0" }]);
  } finally {
    spy.mockRestore();
  }
});

it("masks both cut ends of excerpts before returning them to either model", async () => {
  const secret = "unlisted-phrase";
  // Center the marker so the 4,000-character read cuts through both copies.
  const content = `${"x".repeat(1000)}${secret}${" ".repeat(1654)}marker${" ".repeat(2326)}${secret}`;
  await prisma.memoryDocument.create({
    data: {
      id: "edges",
      userId: "person",
      spaceId: "home",
      scope: "user",
      path: "edges.md",
      content,
    },
  });
  const { result } = run(
    true,
    async function* (request) {
      await request.executeTool!("memory_grep", { in: "notes", pattern: "marker" }, "1");
      const read = await request.executeTool!("memory_read", { id: "edges" }, "2");
      expect(JSON.stringify(read)).not.toMatch(/phrase|unlisted/);
      yield { type: "done", text: '{"answer":"OK","sources":["edges"]}' };
    },
    undefined,
    [secret],
  );
  expect(await result).toMatchObject({
    answer: "OK",
    sources: [
      { id: "edges", excerpt: expect.stringMatching(/^\[redacted\] +marker +\[redacted\]$/) },
    ],
  });
});

it("uses the author's connection on a shared bot, keeps local runs local and falls back when the model disappears", async () => {
  const where = { id: context.userId };
  const secret = await secretStore.put("fixture-model-key", context);
  await prisma.secret.create({ data: { ...secret, userId: context.userId, kind: "model" } });
  const credential = await prisma.userModelCredential.create({
    data: { userId: context.userId, provider: "scripted", label: "Test", secretId: secret.id },
  });
  const select = (memoryModelId: string | null) =>
    prisma.user.update({
      where,
      data: { memoryModelProvider: memoryModelId ? "scripted" : null, memoryModelId },
    });
  onTestFinished(async () => {
    await select(null);
  });
  await select("scripted");
  const runtime = new ScriptedAgentRuntime();
  const seen: AgentRunModel[] = [];
  runtime.run = async function* ({ model, prompt }) {
    if (!JSON.parse(prompt).history.length) {
      yield {
        type: "done",
        answer: { name: "memory_grep", value: { pattern: "changed", in: "all" } },
      };
      return;
    }
    seen.push(model);
    yield { ...usage, provider: model.provider, model: model.id };
    yield { type: "done", answer: { name: "finish", value: { answer: "Found", sources: [] } } };
  };
  const billed = vi.fn(async () => {});
  const parent = { provider: "test", id: "parent" };
  async function search(model: AgentRunModel = parent) {
    const result = await recall(
      deps(),
      context,
      {
        runtime,
        bindRun: bindHarnesses({ ...deps(), runtime }),
        cli: false,
        model,
        usage: billed,
        allowed: () => true,
        secrets: [],
        threadId: "member",
        botId: "shared",
        ownerId: "other",
        primary: false,
      },
      "What changed?",
    );
    expect(result).toMatchObject({ answer: "Found" });
    return seen.pop();
  }
  expect(await search()).toMatchObject({
    provider: "scripted",
    id: "scripted",
    apiKey: "fixture-model-key",
  });
  expect(billed).toHaveBeenCalledWith(
    expect.objectContaining({ provider: "scripted", model: "scripted" }),
  );
  for (const local of [
    { provider: "local", id: "local" },
    { provider: "openai-compatible", id: "custom", baseUrl: "http://127.0.0.1" },
  ])
    expect(await search(local)).toEqual(local);
  await select("retired");
  expect(await search()).toEqual(parent);
  await select("scripted");
  await prisma.userModelCredential.delete({ where: { id: credential.id } });
  expect(await search()).toEqual(parent);
});
