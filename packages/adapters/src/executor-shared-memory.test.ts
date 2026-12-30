import type {
  AdapterContext,
  AgentRunRequest,
  MemoryReadRequest,
  SaveMemoryRequest,
} from "@tangow/adapter-kit";
import { MemoryEditError } from "@tangow/adapter-kit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type * as ComputerLifecycleModule from "./computer-lifecycle.js";
import { createRunExecutor } from "./executor.js";
import * as memorySearch from "./memory-search.js";
import { recordingSessionLog } from "./session-log/recording.test-support.js";

vi.mock("./computer-lifecycle.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ComputerLifecycleModule>()),
  acquireComputerExecutionLease: async () => null,
  provisionComputer: async () => ({ id: "computer-1", kind: "docker" }),
}));

/** A run on the owner's bot, with a default call to remember. */
function fixture(options: {
  visibility: string;
  runUserId: string;
  args?: object;
  people?: string[];
  channelId?: string;
  source?: "channel" | "app";
  untrustedSteering?: boolean;
  untrustedPrompt?: boolean;
  trigger?: string;
  model?: { provider: string; baseUrl?: string };
  tools?: string[];
  primary?: boolean;
  helper?: boolean;
}) {
  const run = {
    id: "run-1",
    botId: "bot-1",
    threadId: "thread-1",
    taskId: "task-1",
    spaceId: "space-1",
    userId: options.runUserId,
    status: "queued",
    createdAt: new Date(0),
    routineId: options.untrustedPrompt === undefined ? null : "routine-1",
    routinePromptTrusted: options.untrustedPrompt === false,
    trigger: options.trigger ?? (options.channelId ? "messaging" : "user"),
    sourceMessageId: options.channelId || options.source ? "post" : null,
    leaseFence: 0,
    modelProvider: options.model?.provider,
    modelId: options.model && "chosen",
  };
  const log = recordingSessionLog();
  const channelPost = options.channelId && {
    kind: "channel_message",
    provider: "test",
    channelId: options.channelId,
    fromAddress: "sender",
    fromLabel: "Member",
    text: "Remember",
  };
  const people = options.people?.map((id) => ({ user: { id, name: id, image: null } }));
  const prisma = {
    steeringMessage: { findFirst: async () => null, findMany: async () => [] },
    sessionEntry: {
      ...log.sessionEntry,
      findUnique: async () =>
        run.sourceMessageId
          ? {
              type: "user.message",
              seq: 1,
              payload: {
                source: options.source ?? "channel",
                blocks: [channelPost || { kind: "text", text: "Remember" }],
              },
            }
          : null,
    },
    $queryRaw: log.queryRaw,
    $transaction: async (work: (tx: unknown) => unknown) => work(prisma),
    usageRecord: { create: vi.fn() },
    run: {
      createManyAndReturn: async () => [{ id: "helper-run" }],
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => run),
      findUniqueOrThrow: vi.fn(async () => run),
      updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(run, data);
        return { count: 1 };
      }),
    },
    bot: {
      findFirst: vi.fn(async () => ({ visibility: options.visibility })),
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.botId,
        userId: "owner",
        visibility: options.visibility,
        connectors: [],
        name: "Notes",
        title: "Notes",
        description: "",
        computerId: "computer-1",
        computer: { id: "computer-1", scope: "dedicated" },
      })),
      findMany: vi.fn(async ({ select }: { select?: { modelProvider?: boolean } }) =>
        select?.modelProvider
          ? [
              {
                id: "other",
                spaceId: run.spaceId,
                userId: "owner",
                space: { memberships: [{ modelAuto: false }] },
              },
            ]
          : [],
      ),
    },
    attempt: {
      count: vi.fn(async () => 0),
      create: vi.fn(async () => ({ id: "attempt-1" })),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    thread: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.threadId,
        botId: !people && run.userId === "owner" ? run.botId : null,
        groupId: people ? "group-1" : null,
      })),
    },
    botSection: { findMany: async () => [] },
    chatGroup: {
      findMany: async () => [],
      findUnique: async () => ({
        name: "Group",
        userId: "owner",
        members: [],
        people: people?.map(({ user }) => ({ userId: user.id, createdAt: new Date(0) })),
      }),
    },
    chatGroupPerson: { findMany: async () => people },
    routine: {
      findFirst: async () => null,
      findUnique: async () => ({ untrustedPrompt: options.untrustedPrompt, crons: [] }),
    },
    task: {
      create: async () => ({ id: "helper-task" }),
      findUniqueOrThrow: vi.fn(async () => ({ id: run.taskId, prompt: "Remember" })),
    },
    connection: { findMany: vi.fn(async () => []) },
    user: {
      findUnique: async () => (options.primary ? { primaryBotId: run.botId } : null),
      findMany: async () => [],
    },
    spaceMember: {
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => ({ modelAuto: false }),
    },
    spaceModelCategory: { findMany: async () => [] },
    spaceModelPreference: {
      findFirst: async () =>
        options.model && {
          modelId: "chosen",
          credential: { provider: options.model.provider, secretId: "model" },
        },
    },
    secret: { findFirst: async () => ({ id: "model" }) },
    userModelCredential: { findFirst: vi.fn(async () => null) },
    deploymentSettings: {
      findUnique: vi.fn(async () => ({
        defaultModelProvider: "scripted",
        defaultModelId: "scripted",
      })),
    },
    taughtSkill: { findMany: vi.fn(async () => []) },
    agentSecret: { findMany: vi.fn(async () => []) },
    agentSkill: { findMany: vi.fn(async () => []) },
    skillSetting: { findMany: vi.fn(async () => []) },
    botSkill: { findMany: vi.fn(async () => []) },
    botMcpServer: { findMany: vi.fn(async () => []) },
    scratchpadItem: {
      findMany: vi.fn(async () => [
        {
          id: "item",
          title: "scratchpad-canary",
          notes: "",
          status: "open",
          createdAt: new Date(0),
          updatedAt: new Date(0),
        },
      ]),
    },
    actionApprovalRule: { findMany: vi.fn(async () => []) },
    actionAutoReviewPreference: { findUnique: vi.fn(async () => ({ enabled: false })) },
    externalEffect: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: "effect-1" })),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
  };
  const save = vi.fn(
    async (
      _request: SaveMemoryRequest,
      _context: AdapterContext,
    ): Promise<{ id: string; scope: SaveMemoryRequest["scope"]; replaced?: string }> => ({
      id: "memory",
      scope: _request.scope,
    }),
  );
  const read = vi.fn(async ({ scope, acrossSpaces }: MemoryReadRequest) => ({
    documents: [
      { path: "MEMORY.md", revision: 1, content: `${acrossSpaces ? "person" : scope}-canary` },
    ],
  }));
  const finalizeRun = vi.fn(async () => ({ continuationRunId: null }));
  const results: unknown[] = [];
  const runtimeRun = vi.fn(async function* (request: AgentRunRequest) {
    if (request.answer) {
      const { history } = JSON.parse(request.prompt);
      yield {
        type: "usage" as const,
        model: "small",
        provider: "test",
        inputTokens: 9,
        outputTokens: 3,
      };
      yield {
        type: "done" as const,
        answer: history.length
          ? { name: "finish", value: { answer: "Found", sources: ["source"] } }
          : { name: "memory_read", value: { id: "source" } },
      };
      return;
    }
    const agent = options.helper
      ? await request.startSubagent!({
          callId: "helper",
          name: "test",
          task: "Find",
          args: {},
          model: { provider: "test", id: "small" },
          modelDecision: { mode: "fixed", provider: "test", modelId: "small" },
        })
      : request;
    if (options.untrustedSteering) await request.claimSteering!([]);
    for (const name of options.tools ?? ["remember"]) {
      results.push(
        await agent.executeTool!(name, { content: "Ship on Thursdays", ...options.args }, name),
      );
    }
    yield { type: "done" as const, text: "Noted." };
  });
  const executor = createRunExecutor({
    sessionLog: log.sessionLog,
    prisma,
    runtime: {
      describe: () => ({ capabilities: { scripted: false } }),
      run: runtimeRun,
    },
    sandbox: { describe: () => ({ capabilities: { graphical: false } }) },
    memory: { read, save },
    events: {
      claimSteering: async () => [
        { id: "external", messageId: "post", text: "Remember", untrusted: true },
      ],
      append: vi.fn(async () => undefined),
      pauseRunForInput: vi.fn(async () => true),
      finalizeRun,
    },
    jobs: { enqueue: vi.fn(async () => undefined) },
    secrets: [],
    secretStore: {
      load: () => JSON.stringify({ kind: "openai_compatible", baseUrl: options.model?.baseUrl }),
    },
  } as unknown as Parameters<typeof createRunExecutor>[0]);
  async function execute() {
    await executor.continueRun(run.id, "worker-1");
    expect(finalizeRun).toHaveBeenCalledWith(expect.objectContaining({ outcome: "completed" }));
    return runtimeRun.mock.calls[0]![0];
  }
  return {
    execute,
    results,
    usage: prisma.usageRecord.create,
    read,
    save,
    scratchpad: prisma.scratchpadItem.findMany,
    async run() {
      const remember = (await execute()).tools.find((tool) => tool.name === "remember")!;
      const [[request, context]] = save.mock.calls as [[SaveMemoryRequest, AdapterContext]];
      return {
        saved: { scope: request.scope, as: context.userId },
        offersTeam: Boolean(
          (remember.inputSchema as { properties: Record<string, unknown> }).properties.team,
        ),
      };
    },
  };
}

describe("remember on a shared bot", () => {
  it("lets a peer-started run recall facts but refuses even direct calls to save them", async () => {
    const f = fixture({
      visibility: "space",
      runUserId: "owner",
      trigger: "bot_message",
      args: { about: "user" },
    });
    const request = await f.execute();
    const names = request.tools.map((tool) => tool.name);
    expect(request.prompt).toContain("bot-canary");
    expect(names).not.toContain("remember");
    expect(names).not.toContain("recall");
    expect(f.results).toEqual([{ error: expect.stringContaining("unavailable") }]);
    expect(f.save).not.toHaveBeenCalled();
  });

  it("returns the correction and the current version on a stale id", async () => {
    const f = fixture({
      visibility: "space",
      runUserId: "owner",
      args: { replaces: "previous" },
      tools: ["remember", "remember"],
    });
    f.save.mockResolvedValueOnce({ id: "current1", scope: "bot", replaced: "Ship on Mondays" });
    f.save.mockRejectedValueOnce(
      new MemoryEditError({ id: "current1", text: "Ship on Thursdays" }),
    );
    await f.execute();
    expect(f.results).toEqual([
      { id: "current1", replaced: "Ship on Mondays" },
      { error: "Memory already replaced.", current: { id: "current1", text: "Ship on Thursdays" } },
    ]);
  });

  it.each([
    { runUserId: "owner", model: { provider: "local" }, personal: false },
    { runUserId: "owner", untrustedSteering: true, personal: false },
    { runUserId: "member", personal: "space" },
    { runUserId: "owner", personal: "user" },
  ])(
    "restricts id-based edits without a declared level for $runUserId ($personal)",
    async (options) => {
      const f = fixture({
        visibility: "space",
        ...options,
        args: { replaces: "previous" },
      });
      await f.execute();
      expect(f.save.mock.calls[0]![0].replaces).toMatchObject({
        id: "previous",
        personal: options.personal,
        keepLevel: true,
      });
    },
  );

  it("allows the owner to edit existing team memories after making a bot private", async () => {
    const f = fixture({
      visibility: "private",
      runUserId: "owner",
      args: { replaces: "previous" },
    });
    const request = await f.execute();
    const tool = request.tools.find((tool) => tool.name === "remember")!;
    expect(tool.inputSchema.properties).not.toHaveProperty("team");
    expect(f.save.mock.calls[0]![0].replaces).toMatchObject({ team: true, keepLevel: true });
  });

  it("allows a member to save for the team", async () => {
    const f = fixture({ visibility: "space", runUserId: "dana", args: { team: true } });

    await expect(f.run()).resolves.toMatchObject({
      saved: { scope: "team", as: "dana" },
      offersTeam: true,
    });
    expect(f.results).toEqual([{ id: "memory" }]);
  });

  it("saves a member's own fact in their own memory of the bot", async () => {
    const f = fixture({ visibility: "people", runUserId: "dana", args: {} });

    await expect(f.run()).resolves.toMatchObject({ saved: { scope: "bot", as: "dana" } });
  });

  it("offers no team flag on a private bot and ignores one", async () => {
    const f = fixture({ visibility: "private", runUserId: "owner", args: { team: true } });

    await expect(f.run()).resolves.toMatchObject({
      saved: { scope: "bot", as: "owner" },
      offersTeam: false,
    });
  });
});

describe("remember across bots", () => {
  const shared = { visibility: "space", runUserId: "member", args: { about: "user" } };

  it.each([
    ["routine", "user"],
    ["webhook", "user"],
    ["messaging", "space"],
  ])("keeps %s writes with the bot", async (trigger, about) => {
    const f = fixture({ ...shared, trigger, args: { about } });
    const request = await f.execute();
    const tool = request.tools.find((tool) => tool.name === "remember")!;
    expect(tool.inputSchema.properties).not.toHaveProperty("about");
    expect(f.results).toEqual([{ error: expect.any(String) }]);
    expect(f.save).not.toHaveBeenCalled();
    await expect(fixture({ ...shared, trigger, args: {} }).run()).resolves.toMatchObject({
      saved: { scope: "bot" },
    });
  });

  it("distinguishes a queued webhook from a follow-up the person wrote", async () => {
    const followUp = { ...shared, trigger: "follow_up" };
    const f = fixture({ ...followUp, source: "channel" });
    const request = await f.execute();
    const tool = request.tools.find((tool) => tool.name === "remember")!;
    expect(tool.inputSchema.properties).not.toHaveProperty("about");
    expect(f.save).not.toHaveBeenCalled();
    await expect(fixture({ ...followUp, source: "app" }).run()).resolves.toMatchObject({
      saved: { scope: "space" },
    });
  });

  it.each(["user", "space"])(
    "refuses %s writes after an outside message steers a person's run",
    async (about) => {
      const f = fixture({ ...shared, args: { about }, untrustedSteering: true });
      const request = await f.execute();
      expect(
        request.tools.find((tool) => tool.name === "remember")?.inputSchema.properties,
      ).toHaveProperty("about");
      expect(f.results).toEqual([{ error: expect.any(String) }]);
      expect(f.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["password: example42", "password: [Redacted]"],
    ["API_KEY: demo-123", "API_KEY: [Redacted]"],
    ["Authorization: Basic ZGVtbw==", "Authorization: Basic [Redacted]"],
    ["Authorization: Bearer example", "Authorization: Bearer [Redacted]"],
    ["AWS_SECRET_ACCESS_KEY=fixture", "AWS_SECRET_ACCESS_KEY=[Redacted]"],
    ["secret_key=fixture", "secret_key=[Redacted]"],
    [
      "https://example.test/?token=fixture&lang=fr#help",
      "https://example.test/?token=[Redacted]&lang=fr#help",
    ],
    ["https://example.test/?token=&next=2", null],
    ["password: ask the office", null],
    ["Design tokens: use kebab-case names.", null],
    ["Bearer of bad news", null],
    ["Design tokens: team42@example.com", null],
    ["Design tokens: https://example.test/docs/tokens?page=2", null],
  ])("reports any credentials masked when saving %s", async (content, masked) => {
    const f = fixture({ ...shared, args: { ...shared.args, content } });
    await f.execute();
    expect(f.save.mock.calls[0]![0].text).toBe(masked ?? content);
    expect(f.results).toEqual([{ id: "memory", ...(masked && { masked: true }) }]);
  });

  it.each(["user", "space"])("refuses to combine %s and team memory", async (about) => {
    const f = fixture({ ...shared, args: { about, team: true } });
    await f.execute();
    expect(f.results).toEqual([{ error: expect.any(String) }]);
    expect(f.save).not.toHaveBeenCalled();
  });

  it.each([
    { provider: "local", about: "user", scope: "bot" },
    {
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:8080/v1",
      about: "space",
      scope: "bot",
    },
    {
      provider: "openai-compatible",
      baseUrl: "https://models.example.test/v1",
      about: "space",
      scope: "space",
    },
  ])(
    "reports where it saved a $about fact on $provider at $baseUrl",
    async ({ about, scope, ...model }) => {
      const f = fixture({
        ...shared,
        runUserId: "owner",
        args: { about, path: "ignored.md" },
        model,
      });
      const request = await f.execute();
      expect(request.prompt).toContain("person-canary");
      const tool = request.tools.find((tool) => tool.name === "remember")!;
      if (scope === "space") {
        expect(tool.inputSchema.properties).toHaveProperty("about.enum", ["user", "space", "bot"]);
      } else {
        expect(tool.inputSchema.properties).not.toHaveProperty("about");
      }
      expect(f.results).toEqual([{ id: "memory" }]);
      expect(tool.inputSchema.properties).not.toHaveProperty("path");
      expect(f.save.mock.calls[0]![0].scope).toBe(scope);
    },
  );
});

describe("memory isolation in group chats", () => {
  const shared = { visibility: "space", runUserId: "owner" };
  const tools = [
    "recall",
    "remember",
    "scratchpad_list",
    "scratchpad_add",
    "scratchpad_update",
    "scratchpad_complete",
    "scratchpad_remove",
  ];

  it("blocks recall once outside steering arrives even though it was offered", async () => {
    const f = fixture({
      ...shared,
      tools: ["recall"],
      args: { question: "What changed?" },
      untrustedSteering: true,
    });
    const request = await f.execute();
    expect(request.tools.map((tool) => tool.name)).toContain("recall");
    expect(f.results).toEqual([{ error: expect.stringContaining("unavailable") }]);
  });

  it.each([{ people: undefined }, { people: ["owner"] }])(
    "uses private memory alone ($people)",
    async ({ people }) => {
      const f = fixture({ ...shared, people });
      const request = await f.execute();
      for (const source of ["person", "user", "bot", "team", "scratchpad"]) {
        expect(request.prompt).toContain(`${source}-canary`);
      }
      expect(request.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(tools));
      expect(request.instructions).toContain("scratchpad_add");
      expect(f.results).toEqual([{ id: "memory" }]);
    },
  );

  it("defaults a solo member’s save to the channel without giving another person’s bot account memory", async () => {
    const f = fixture({ ...shared, runUserId: "member", people: ["member"] });
    const request = await f.execute();
    expect(request.prompt).toContain("user-canary");
    expect(request.prompt).not.toContain("person-canary");
    expect(f.save.mock.calls[0]).toMatchObject([
      { scope: "group", groupId: "group-1" },
      { userId: "member" },
    ]);
  });

  it.each(["messaging", "follow_up"])(
    "keeps memory out of a linked channel on %s",
    async (trigger) => {
      const f = fixture({ ...shared, trigger, channelId: "channel-1", args: { about: "user" } });
      const request = await f.execute();
      expect(f.save).not.toHaveBeenCalled();
      expect(f.results).toEqual([{ error: expect.stringContaining("unavailable") }]);
      expect(request.tools.map((tool) => tool.name)).not.toContain("recall");
      expect(JSON.stringify(request)).not.toContain("-canary");
    },
  );

  it("offers only channel saves to a member and keeps the message as evidence", async () => {
    const f = fixture({
      ...shared,
      runUserId: "member",
      people: ["owner", "member"],
      source: "app",
    });
    const request = await f.execute();
    const tool = request.tools.find((tool) => tool.name === "remember")!;
    expect(tool).toBeDefined();
    for (const field of ["about", "space", "team"])
      expect(tool.inputSchema.properties).not.toHaveProperty(field);
    for (const name of tools.filter((name) => name !== "remember"))
      expect(request.tools.map((tool) => tool.name)).not.toContain(name);
    expect(request.prompt).not.toContain("-canary");
    expect(f.save.mock.calls[0]?.[0]).toMatchObject({
      scope: "group",
      groupId: "group-1",
      sourceThreadId: "thread-1",
      sourceMessageId: "post",
    });
  });

  it("still lets a person alone choose their account explicitly", async () => {
    const f = fixture({ ...shared, people: ["owner"], args: { about: "user" } });
    await f.execute();
    expect(f.save.mock.calls[0]?.[0].scope).toBe("user");
  });

  it.each([true, false])(
    "limits channel writes to trusted routines (untrusted=%s)",
    async (untrustedPrompt) => {
      const f = fixture({ ...shared, people: ["owner"], trigger: "routine", untrustedPrompt });
      await f.execute();
      expect(f.save).toHaveBeenCalledTimes(untrustedPrompt ? 0 : 1);
    },
  );

  it.each([
    { trigger: "webhook" },
    { untrustedSteering: true },
    { trigger: "follow_up", source: "channel" as const },
  ])("refuses outside writes even in a solo channel ($trigger)", async (options) => {
    const f = fixture({ ...shared, people: ["owner"], ...options });
    await f.execute();
    expect(f.save).not.toHaveBeenCalled();
  });

  it.each([{ people: [] }, { people: ["member"] }])(
    "isolates a group with $people",
    async ({ people }) => {
      const f = fixture({ ...shared, people, tools: [] });
      const request = await f.execute();
      expect(JSON.stringify(request)).not.toContain("-canary");
      expect(f.read).not.toHaveBeenCalled();
      expect(f.scratchpad).not.toHaveBeenCalled();
      const names = request.tools.map((tool) => tool.name);
      for (const name of tools) expect(names).not.toContain(name);
      expect(request.instructions).not.toContain('about: "user"');
      expect(request.instructions).not.toContain("scratchpad_add");
      expect(request.prompt).not.toContain("call remember first.");
    },
  );

  it("refuses direct calls to hidden tools before they can read or write", async () => {
    const hidden = [...tools, "message_bot"];
    const f = fixture({
      ...shared,
      people: ["owner", "member"],
      tools: hidden,
      args: {
        about: "user",
        title: "Test",
        id: "item",
        itemId: "item",
        query: "Test",
        message: "Test",
        bot_id: "bot-2",
      },
    });
    await f.execute();
    expect(f.save).not.toHaveBeenCalled();
    expect(f.results).toEqual(
      hidden.map(() => ({ error: expect.stringContaining("unavailable") })),
    );
  });
});

it.each([
  { primary: true, runUserId: "owner", bots: ["bot-1", "other"] },
  { primary: true, runUserId: "owner", bots: ["bot-1", "other"], people: ["owner"] },
  { primary: false, runUserId: "owner", bots: ["bot-1"] },
  { primary: false, runUserId: "member", bots: ["bot-1"] },
])(
  "scopes recall and bills both calls for $runUserId, primary=$primary, channel=$people",
  async ({ primary, runUserId, bots, people }) => {
    const search = vi.spyOn(memorySearch, "searchMemory").mockResolvedValue({
      sources: [{ id: "source", author: "person", at: "2025-01-01", excerpt: "Evidence" }],
    });
    onTestFinished(() => {
      search.mockRestore();
    });
    const f = fixture({
      primary,
      runUserId,
      people,
      visibility: "space",
      tools: ["recall"],
      args: { question: "What changed?" },
    });
    await f.execute();
    expect(f.results).toMatchObject([{ answer: "Found", sources: [{ id: "source" }] }]);
    expect(search.mock.calls[0]?.[1]).toMatchObject({ userId: runUserId, botIds: bots });
    const spend = {
      userId: runUserId,
      botId: "bot-1",
      runId: "run-1",
      category: "recall",
      model: "small",
    };
    expect(f.usage.mock.calls.map(([row]) => row.data)).toMatchObject([spend, spend]);
  },
);

it("refuses direct recall from a synchronous helper in the person's own run", async () => {
  const f = fixture({
    helper: true,
    runUserId: "owner",
    visibility: "private",
    tools: ["recall"],
    args: { question: "What changed?" },
  });
  await f.execute();
  expect(f.results).toEqual([{ error: expect.stringContaining("unavailable") }]);
  expect(f.usage).not.toHaveBeenCalled();
});
