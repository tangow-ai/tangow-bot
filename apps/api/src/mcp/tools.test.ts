import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createRouterClient } from "@orpc/server";
import { createInMemorySkillLock, InMemoryJobQueue } from "@tangow/adapters";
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
const GUIDE = new URL("./skills/team-design/SKILL.md", import.meta.url);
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
    await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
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
    jobs: new InMemoryJobQueue(),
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

  const grants: McpGrants = {
    resourceMetadataUrl: "http://127.0.0.1/.well-known/oauth-protected-resource/mcp",
    resolveMcpGrant: async () => ({
      status: 200,
      grantId: "grant-1",
      ...actor,
      scopes: ["tangow:configure"],
    }),
    recordMcpUse: async () => undefined,
  };
  app = new Hono();
  await mountMcp(app, { grants, router, trusted: () => true });
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://127.0.0.1/mcp"), {
      requestInit: { headers: { authorization: "Bearer test-token" } },
      fetch: (input, init) => Promise.resolve(app.request(input as string, init)),
    }),
  );
}, 60_000);

afterAll(async () => {
  await client?.close();
  await database?.close();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe("MCP configuration tools", () => {
  it("lists the thirteen tools in order, guide last", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((item) => item.name)).toEqual([
      "list_bots",
      "create_bot",
      "update_bot",
      "list_groups",
      "create_group",
      "update_group",
      "list_routines",
      "create_routine",
      "update_routine",
      "list_agent_skills",
      "create_agent_skill",
      "update_agent_skill",
      "get_team_design_guide",
    ]);
    expect(client.getInstructions()).toBe(
      "Read the team design guide before creating bots or groups.",
    );
  });

  it("serves the guide file byte for byte", async () => {
    const guide = await tool("get_team_design_guide");
    expect(guide.structuredContent).toBeUndefined();
    expect(guide.content).toEqual([{ type: "text", text: await readFile(GUIDE, "utf8") }]);
  });

  it("configures bots, groups, routines and skills through the router", async () => {
    const bots = await tool("list_bots");
    const listed = bots.structuredContent!.result as { id: string; instructions: string }[];
    expect(listed.find((bot) => bot.id === sharedBotId)?.instructions).toBe("");
    expect(listed.every((bot) => !("preview" in bot))).toBe(true);

    const created = await tool("create_bot", { name: "Helper", spawnKey: "helper-1" });
    const botId = created.structuredContent!.result.id as string;
    expect(created.structuredContent!.result).toMatchObject({
      name: "Helper",
      spawnKey: "helper-1",
    });
    const updated = await tool("update_bot", { botId, title: "Assistant" });
    expect(updated.structuredContent!.result).toMatchObject({ id: botId, title: "Assistant" });

    const group = await tool("create_group", { name: "Duo", botIds: [ownBotId, botId] });
    const groupId = group.structuredContent!.result.id as string;
    await database.prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, {
        threadId: group.structuredContent!.result.threadId,
        botId,
        blocks: [{ kind: "text", text: GROUP_PREVIEW }],
      }),
    );
    const renamed = await tool("update_group", { groupId, description: "Pair" });
    expect(renamed.structuredContent!.result).toMatchObject({ id: groupId, description: "Pair" });
    const groups = await tool("list_groups");
    expect(groups.structuredContent!.result.map((item: { id: string }) => item.id)).toContain(
      groupId,
    );

    const routine = await tool("create_routine", {
      botId,
      name: "Morning",
      prompt: "Summarize the news",
      crons: ["0 9 * * 1"],
    });
    const routineId = routine.structuredContent!.result.id as string;
    const edited = await tool("update_routine", { routineId, name: "Morning brief" });
    expect(edited.structuredContent!.result).toMatchObject({
      id: routineId,
      name: "Morning brief",
    });
    const routines = await tool("list_routines", { botId });
    expect(routines.structuredContent!.result.map((item: { id: string }) => item.id)).toEqual([
      routineId,
    ]);

    const skill = await tool("create_agent_skill", {
      name: "greeter",
      description: "Greets people",
      body: "Say hello.",
    });
    const skillId = skill.structuredContent!.result.id as string;
    const revised = await tool("update_agent_skill", { skillId, description: "Greets everyone" });
    expect(revised.structuredContent!.result).toMatchObject({
      id: skillId,
      description: "Greets everyone",
    });
    const skills = await tool("list_agent_skills", { botId });
    expect(skills.structuredContent!.result.map((item: { id: string }) => item.id)).toContain(
      skillId,
    );
    expect((await tool("list_agent_skills")).isError).toBeUndefined();

    // Seeded source strings never reach any serialized reply, text or structured.
    const everything = JSON.stringify(
      await Promise.all([tool("list_bots"), tool("list_groups"), tool("get_team_design_guide")]),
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

  it("reports failures as safe text without structured content", async () => {
    await client.listTools();
    const missing = await tool("update_bot", { botId: "no-such-bot", title: "x" });
    expect(missing).toEqual({
      isError: true,
      content: [{ type: "text", text: "Resource not found" }],
    });
    const provider = await tool("update_bot", {
      botId: ownBotId,
      modelProvider: "openrouter",
      modelId: "test-model",
    });
    expect(provider).toEqual({
      isError: true,
      content: [{ type: "text", text: "Connect that model provider in Tangow, then retry." }],
    });
  });

  it("resolves a thinking level from the granted space only", async () => {
    await client.listTools();
    const { prisma } = database;
    const { createRepos } = await import("@tangow/db");
    const homeId = (
      await prisma.spaceMember.findFirstOrThrow({
        where: { userId: "dana", spaceId: { not: actor.spaceId } },
      })
    ).spaceId;
    const primary = await createRepos(prisma).createBot(
      { ...actor, spaceId: homeId },
      { name: "Primary", title: "", description: "", instructions: "", notifyOnFinish: false },
    );
    await prisma.user.update({ where: { id: "dana" }, data: { primaryBotId: primary.id } });
    const preferences = vi.spyOn(prisma.spaceModelPreference, "findFirst");
    const entries = vi.spyOn(prisma.sessionEntry, "count");
    try {
      const updated = await tool("update_bot", { botId: ownBotId, thinkingLevel: "high" });
      expect(updated.isError).toBeUndefined();
      expect(preferences).toHaveBeenCalled();
      for (const [query] of preferences.mock.calls) {
        expect(query?.where?.spaceId).toBe(actor.spaceId);
      }
      expect(entries).not.toHaveBeenCalled();
    } finally {
      preferences.mockRestore();
      entries.mockRestore();
    }
  });
});
