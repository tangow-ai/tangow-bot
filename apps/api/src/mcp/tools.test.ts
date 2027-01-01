import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createRouterClient } from "@orpc/server";
import {
  createInMemorySkillLock,
  EncryptedSecretStore,
  ScriptedAgentRuntime,
} from "@tangow/adapters";
import type { McpGrants } from "@tangow/auth";
import type { Actor } from "@tangow/contracts";
import {
  acceptSpaceInvitation,
  bootstrapUserSpace,
  createBotMessageInTransaction,
  createSpaceForMember,
  createSpaceInvitations,
  setBotSharing,
} from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { mountMcp } from "./http.js";

const env = { signupsEnabled: "true", signupAllowlist: undefined };
const GUIDE = new URL("./skills/create-bot/SKILL.md", import.meta.url);
const OWNER_INSTRUCTIONS = "seed-owner-private-instructions";
const BOT_PREVIEW = "seed-bot-preview-text";
const GROUP_PREVIEW = "seed-group-preview-text";

let database: PgliteDatabase;
let dataDir: string;
let app: Hono;
let actor: Actor;
let ownBotId: string;
let sharedBotId: string;
let client: Client;
const enqueue = vi.fn();
let primary: string;
let router: ReturnType<typeof createRouter>;

const tool = async (name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return result as {
    isError?: boolean;
    structuredContent?: { result: any };
    content: { type: string; text: string }[];
  };
};

beforeAll(async () => {
  database = await openPgliteDatabase();
  const { prisma } = database;
  dataDir = await mkdtemp(path.join(tmpdir(), "tangow-mcp-tools-"));
  for (const id of ["owner", "dana"]) {
    await prisma.user.create({
      data: { id, name: id, email: `${id}@tangow.test`, timezone: "Asia/Tokyo" },
    });
    await bootstrapUserSpace(prisma, { id }, env);
  }
  const home = (await prisma.spaceMember.findFirstOrThrow({ where: { userId: "owner" } })).spaceId;
  const space = (
    await createSpaceForMember(prisma, { currentSpaceId: home, userId: "owner", name: "Team" })
  ).id;
  const [invitation] = await createSpaceInvitations(prisma, {
    spaceId: space,
    userId: "owner",
    emails: ["dana@tangow.test"],
  });
  await acceptSpaceInvitation(prisma, { token: invitation!.id, userId: "dana" });
  router = createRouter({
    prisma,
    dataDir,
    skillLock: createInMemorySkillLock(),
    events: { notify: async () => undefined, append: async () => undefined },
    jobs: { enqueue, cancel: vi.fn() },
    env: {
      agentRuntime: "worker",
      defaultProvider: "openrouter",
      defaultModel: "test-model",
      webOrigin: "http://127.0.0.1:5173",
      screenProxySecret: "fake-test-secret",
      sandboxProvider: "fake",
    },
  } as unknown as RouterDeps);

  // Seed the source records the projections must hide: a shared bot's instructions and previews.
  const ownerActor: Actor = {
    userId: "owner",
    spaceId: space,
    email: "owner@tangow.test",
    isDeploymentOwner: false,
  };
  actor = { userId: "dana", spaceId: space, email: "dana@tangow.test", isDeploymentOwner: false };
  const { createRepos } = await import("@tangow/db");
  const repos = createRepos(prisma);
  const shared = await repos.createBot(ownerActor, {
    name: "Shared",
    title: "",
    description: "",
    instructions: OWNER_INSTRUCTIONS,
    notifyOnFinish: false,
  });
  sharedBotId = shared.id;
  await setBotSharing(prisma, ownerActor, { botId: shared.id, visibility: "space", userIds: [] });
  const own = await repos.createBot(actor, {
    name: "Own",
    title: "",
    description: "",
    instructions: "",
    notifyOnFinish: false,
  });
  ownBotId = own.id;
  await prisma.$transaction((tx) =>
    createBotMessageInTransaction(tx, {
      threadId: own.threadId,
      botId: own.id,
      blocks: [{ kind: "text", text: BOT_PREVIEW }],
    }),
  );

  const personal = await prisma.spaceMember.findFirstOrThrow({
    where: { userId: actor.userId, spaceId: { not: space } },
  });
  primary = (await repos.ensurePrimaryBot({ ...actor, spaceId: personal.spaceId }))!;
  const grants: McpGrants = {
    resourceMetadataUrl: "http://127.0.0.1/.well-known/oauth-protected-resource/mcp",
    resolveMcpGrant: async (token) => ({
      status: 200,
      grantId: "grant-1",
      clientName: null,
      ...actor,
      scopes: token === "both" ? ["tangow:memory", "tangow:configure"] : ["tangow:configure"],
    }),
    recordMcpUse: async () => undefined,
  };
  app = new Hono();
  await mountMcp(app, {
    grants,
    chat: {} as import("./conversation.js").ChatDeps,
    router,
    memory: {
      prisma,
      runtime: new ScriptedAgentRuntime(),
      secretStore: new EncryptedSecretStore("fixture"),
      secrets: [],
    },
    trusted: () => true,
  });
  client = await connect("test-token");
}, 60_000);

async function connect(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://127.0.0.1/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: (input, init) => Promise.resolve(app.request(input as string, init)),
    }),
  );
  return client;
}

afterAll(async () => {
  await client?.close();
  await database?.close();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe("MCP configuration tools", () => {
  it("lists only the configuration tools with described inputs", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((item) => item.name)).toEqual([
      "list_bots",
      "create_bot",
      "update_bot",
      "list_channels",
      "create_channel",
      "update_channel",
      "list_routines",
      "create_routine",
      "update_routine",
      "list_skills",
      "read_skill",
      "create_skill",
      "update_skill",
      "get_team_design_guide",
    ]);
    const both = await connect("both");
    const all = (await both.listTools()).tools;
    expect(all.map((t) => t.name).sort()).toEqual(
      [...tools.map((t) => t.name), "ask_memory", "read_messages"].sort(),
    );
    const shared = await both.callTool({ name: "read_messages", arguments: { bot: sharedBotId } });
    expect(shared.isError).toBe(true);
    expect(JSON.stringify(shared)).not.toContain(sharedBotId);
    await both.close();
    for (const tool of all)
      for (const field of Object.values(tool.inputSchema.properties ?? {}))
        expect(field).toHaveProperty("description", expect.any(String));
  });

  it("serves the guide file byte for byte", async () => {
    const guide = await tool("get_team_design_guide");
    expect(guide.structuredContent).toBeUndefined();
    expect(guide.content).toEqual([{ type: "text", text: await readFile(GUIDE, "utf8") }]);
  });

  it("configures bots, channels, routines and skills through the router", async () => {
    const bots = await tool("list_bots");
    const listed = bots.structuredContent!.result as { id: string; instructions: string }[];
    expect(listed.find((bot) => bot.id === sharedBotId)?.instructions).toBe("");
    expect(Object.keys(listed.find((bot) => bot.id === ownBotId)!).sort()).toEqual([
      "description",
      "id",
      "instructions",
      "isOwner",
      "name",
      "title",
    ]);
    const routinesBefore = await database.prisma.routine.count();

    const created = await tool("create_bot", {
      name: "Helper",
      instructions: "Help the person.",
      spawnKey: "helper-1",
    });
    const botId = created.structuredContent!.result.id as string;
    expect(created.structuredContent!.result).toMatchObject({
      name: "Helper",
    });
    const updated = await tool("update_bot", { botId, title: "Assistant" });
    expect(updated.structuredContent!.result).toMatchObject({ id: botId, title: "Assistant" });

    const group = await tool("create_channel", { name: "Duo", botIds: [ownBotId, botId] });
    const groupId = group.structuredContent!.result.id as string;
    const thread = await database.prisma.thread.findFirstOrThrow({ where: { groupId } });
    await database.prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, {
        threadId: thread.id,
        botId,
        blocks: [{ kind: "text", text: GROUP_PREVIEW }],
      }),
    );
    expect(group.structuredContent!.result).toEqual({
      id: groupId,
      name: "Duo",
      description: "",
      leadBotId: ownBotId,
      bots: [
        { id: ownBotId, name: "Own" },
        { id: botId, name: "Helper" },
      ],
    });
    const renamed = await tool("update_channel", { channelId: groupId, description: "Pair" });
    expect(renamed.structuredContent!.result).toMatchObject({ id: groupId, description: "Pair" });
    const groups = await tool("list_channels");
    expect(groups.structuredContent!.result.map((item: { id: string }) => item.id)).toContain(
      groupId,
    );

    expect(
      (await tool("update_channel", { channelId: groupId, leadBotId: sharedBotId })).content[0]
        ?.text,
    ).toContain("leadBotId must be");
    expect(
      (
        await tool("update_channel", {
          channelId: groupId,
          botIds: [ownBotId, sharedBotId],
          leadBotId: sharedBotId,
        })
      ).structuredContent!.result.leadBotId,
    ).toBe(sharedBotId);
    expect
      .soft(
        (await tool("update_channel", { channelId: groupId, botIds: [ownBotId, "missing"] }))
          .content[0]?.text,
      )
      .toContain("Call list_bots");
    const routine = await tool("create_routine", {
      botId,
      name: "Morning",
      active: false,
      prompt: "Summarize the news",
      crons: ["0 9 * * 1"],
    });
    const routineId = routine.structuredContent!.result.id as string;
    expect(routine.structuredContent!.result).toEqual({
      id: routineId,
      botId,
      name: "Morning",
      prompt: "Summarize the news",
      crons: ["0 9 * * 1"],
      timezone: "Asia/Tokyo",
      active: false,
      notify: false,
      webhookEnabled: false,
      githubEnabled: false,
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: null,
    });
    expect
      .soft((await tool("update_routine", { routineId, crons: ["85 9 * * *"] })).content[0]?.text)
      .toContain("Unknown timezone or schedule");
    const edited = await tool("update_routine", { routineId, name: "Morning brief" });
    expect(edited.structuredContent!.result).toMatchObject({
      id: routineId,
      name: "Morning brief",
      timezone: "Asia/Tokyo",
    });
    const routines = await tool("list_routines", { botId });
    expect(routines.structuredContent!.result).toEqual([edited.structuredContent!.result]);

    const skill = await tool("create_skill", {
      name: "greeter",
      description: "Greets people",
      body: "Say hello.",
    });
    const skillId = skill.structuredContent!.result.id as string;
    const read = await tool("read_skill", { skillId });
    expect(read.structuredContent!.result).toEqual({
      id: skillId,
      name: "greeter",
      description: "Greets people",
      body: "Say hello.",
      readOnly: false,
      visibleBotIds: expect.arrayContaining([botId]),
    });
    const unchanged = await tool("update_skill", {
      skillId,
      body: read.structuredContent!.result.body,
    });
    expect(unchanged.structuredContent).toEqual(read.structuredContent);
    expect(
      (await tool("create_skill", { name: "greeter", description: "Duplicate", body: "Again." }))
        .content[0]?.text,
    ).toContain("already exists");
    const revised = await tool("update_skill", { skillId, description: "Greets everyone" });
    expect(revised.structuredContent!.result).toMatchObject({
      id: skillId,
      description: "Greets everyone",
    });
    const skills = await tool("list_skills", { botId });
    expect(skills.structuredContent!.result.map((item: { id: string }) => item.id)).toContain(
      skillId,
    );
    expect((await tool("list_skills")).isError).toBeUndefined();

    expect(await database.prisma.routine.count()).toBe(routinesBefore + 1);
    expect(await database.prisma.run.count()).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
    // Seeded source strings never reach any serialized reply, text or structured.
    const everything = JSON.stringify(
      await Promise.all([tool("list_bots"), tool("list_channels"), tool("get_team_design_guide")]),
    );
    for (const secret of [OWNER_INSTRUCTIONS, BOT_PREVIEW, GROUP_PREVIEW]) {
      expect(everything).not.toContain(secret);
    }
    const source = createRouterClient(router, { context: { actor } });
    expect((await source.bots.list()).map((bot) => bot.preview)).toContain(BOT_PREVIEW);
    expect((await source.groups.list()).map((item) => item.preview)).toContain(GROUP_PREVIEW);
    const stored = await database.prisma.bot.findUniqueOrThrow({ where: { id: sharedBotId } });
    expect(stored.instructions).toBe(OWNER_INSTRUCTIONS);
  });

  it("explains refusals without returning provider errors or partial results", async () => {
    const schedule = { botId: ownBotId, name: "Schedule", prompt: "Summary", active: false };
    const other = createRouterClient(router, {
      context: { actor: { ...actor, userId: "owner", email: "owner@tangow.test" } },
    });
    const channel = await other.groups.create({
      name: "Shared",
      botIds: [sharedBotId],
      userIds: [actor.userId],
    });
    const created = await tool("create_routine", { ...schedule, webhookEnabled: true });
    const routineId = created.structuredContent!.result.id as string;
    expect
      .soft((await tool("update_routine", { routineId, webhookEnabled: false })).content[0]?.text)
      .toContain("Add a schedule");
    await database.prisma.routine.update({
      where: { id: routineId },
      data: { crons: ["@once"], webhookEnabled: false, lastRunAt: new Date() },
    });
    for (const [name, args, reason] of [
      [
        "create_channel",
        { name: "Duplicate", botIds: [ownBotId, ownBotId] },
        "botIds must be distinct",
      ],
      [
        "update_channel",
        { channelId: channel.id, botIds: [ownBotId, ownBotId] },
        "botIds must be distinct",
      ],
      ["update_channel", { channelId: channel.id, name: "New" }, "creator"],
      ["update_routine", { routineId, active: true }, "already ran"],
      [
        "create_skill",
        { name: "long", description: "Description", body: "x".repeat(100000) },
        "100000",
      ],
      ["update_bot", { botId: "missing", title: "New" }, "Call list_bots"],
      ["update_channel", { channelId: "missing", name: "New" }, "Call list_channels"],
      ["update_routine", { routineId: "missing", name: "New" }, "Call list_routines"],
      ["read_skill", { skillId: "missing" }, "Call list_skills"],
      ["update_bot", { botId: ownBotId }, "Give at least one field"],
      ["create_routine", schedule, "Give at least one schedule"],
      ["create_routine", { ...schedule, crons: ["75 7 * * *"] }, "Unknown timezone or schedule"],
      [
        "create_routine",
        { ...schedule, webhookEnabled: true, timezone: "Missing/City" },
        "Unknown timezone or schedule",
      ],
      [
        "create_routine",
        { botId: ownBotId, name: "Schedule", prompt: "Summary", webhookEnabled: true },
        "active",
      ],
    ] as const) {
      const reply = await tool(name, args);
      expect.soft(reply.isError, name).toBe(true);
      expect.soft(reply.structuredContent, name).toBeUndefined();
      expect.soft(reply.content[0]?.text, name).toContain(reason);
    }
    const skills = (await tool("list_skills")).structuredContent!.result;
    const builtin = skills.find((s: { readOnly: boolean }) => s.readOnly);
    expect(
      (await tool("update_skill", { skillId: builtin.id, body: "Rewrite." })).content[0]?.text,
    ).toContain("read-only");
  });

  it("refuses fields outside the grant instead of silently accepting them", async () => {
    const routine = await tool("create_routine", {
      botId: ownBotId,
      name: "Hook",
      active: false,
      prompt: "Original",
      webhookEnabled: true,
    });
    const { id: routineId } = routine.structuredContent!.result;
    expect(await database.prisma.routine.findUnique({ where: { id: routineId } })).toMatchObject({
      requireToolApproval: true,
      untrustedPrompt: true,
    });
    const { id: groupId } = await createRouterClient(router, { context: { actor } }).groups.create({
      name: "Work",
      botIds: [ownBotId],
    });
    for (const [name, args] of [
      ["create_bot", { name: "Hidden", instructions: "Help.", computerMode: "dedicated" }],
      ["update_bot", { botId: ownBotId, thinkingLevel: "high" }],
      ["update_bot", { botId: ownBotId, spawnKey: "retry" }],
      ["create_channel", { name: "New", botIds: [ownBotId], userIds: [] }],
      ["update_channel", { channelId: groupId, userIds: [] }],
      ["update_channel", { channelId: groupId, pinned: true }],
      ["update_routine", { routineId, crons: ["@once"] }],
      ["update_routine", { routineId, messageProvider: "mail" }],
      [
        "create_skill",
        { name: "hidden", description: "Hidden", body: "Help.", content: "Unsupported" },
      ],
      [
        "create_routine",
        {
          botId: ownBotId,
          name: "Hook",
          active: false,
          prompt: "Test",
          webhookEnabled: true,
          requireToolApproval: false,
        },
      ],
      ["update_routine", { routineId, requireToolApproval: false }],
    ] as const) {
      expect.soft((await tool(name, args)).isError, name).toBe(true);
    }
    const where = { id: routineId };
    await database.prisma.routine.update({
      where,
      data: { requireToolApproval: false, untrustedPrompt: false },
    });
    expect((await tool("update_routine", { routineId, prompt: "Original" })).isError).toBeFalsy();
    expect(await database.prisma.routine.findUnique({ where })).toMatchObject({
      requireToolApproval: false,
      untrustedPrompt: false,
    });
    expect((await tool("update_routine", { routineId, prompt: "Revised" })).isError).toBeFalsy();
    expect(await database.prisma.routine.findUnique({ where })).toMatchObject({
      prompt: "Revised",
      requireToolApproval: true,
      untrustedPrompt: true,
    });
  });

  it.each(["githubEnabled", "webhookEnabled"] as const)(
    "restores approval only when MCP enables %s",
    async (trigger) => {
      const app = createRouterClient(router, { context: { actor } });
      const { id: routineId } = await app.routines.create({
        botId: ownBotId,
        name: "Scheduled",
        prompt: "Report",
        active: false,
        crons: ["0 8 * * *"],
        timezone: "UTC",
        requireToolApproval: false,
      });
      const read = () => database.prisma.routine.findUniqueOrThrow({ where: { id: routineId } });
      await app.routines.update({ routineId, [trigger]: true });
      expect(await read()).toMatchObject({ requireToolApproval: false, [trigger]: true });
      expect((await tool("update_routine", { routineId, [trigger]: true })).isError).toBeFalsy();
      expect(await read()).toMatchObject({ requireToolApproval: false });
      await app.routines.update({ routineId, [trigger]: false });
      const reply = await tool("update_routine", { routineId, [trigger]: true });
      expect(reply.structuredContent!.result).toMatchObject({ [trigger]: true });
      expect(await read()).toMatchObject({ requireToolApproval: true, untrustedPrompt: false });
    },
  );

  it("cannot claim the first bot or install automatic wakes", async () => {
    const { prisma } = database;
    const where = { id: actor.userId };
    await prisma.user.update({ where, data: { primaryBotId: null } });
    const count = await prisma.routine.count();
    try {
      expect((await tool("create_bot", { name: "First", instructions: "Help." })).isError).toBe(
        true,
      );
      expect(await prisma.user.findUnique({ where })).toMatchObject({ primaryBotId: null });
      expect(await prisma.routine.count()).toBe(count);
      expect(await prisma.run.count()).toBe(0);
      expect(enqueue).not.toHaveBeenCalled();
    } finally {
      await prisma.user.update({ where, data: { primaryBotId: primary } });
    }
  });
});
