import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { RouterClient } from "@orpc/server";
import { createRouterClient, ORPCError } from "@orpc/server";
import { readUserTimeContext } from "@tangow/adapters";
import type { McpAccessScope } from "@tangow/auth";
import { MCP_CHAT_SCOPE, MCP_CONFIGURE_SCOPE, MCP_MEMORY_SCOPE } from "@tangow/auth";
import type { Actor, AgentSkill, Group } from "@tangow/contracts";
import { groupLeadBotId, isValidTimezone, parseSkillMd } from "@tangow/core";
import { IsolationError, RESOURCE_NOT_FOUND } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { z } from "zod";
import type { createRouter } from "../router.js";
import type { ChatAccess } from "./conversation.js";
import { sendMessage, stopWork, waitForReply } from "./conversation.js";
import type { MemoryAccess, ToolContext } from "./memory.js";
import { askMemory, primaryBot, readMessages, ToolError } from "./memory.js";
import {
  answer,
  bot,
  channel,
  messages,
  routine,
  skill,
  skillSummary,
  TOOLS,
  turn,
} from "./schemas.js";

type Router = ReturnType<typeof createRouter>;
export type Client = RouterClient<Router>;
type Name = keyof typeof TOOLS;
type Input<K extends Name> = z.output<(typeof TOOLS)[K]["input"]>;

interface McpToolContext {
  server: McpServer;
  router: Router;
  actor: Actor;
  memory: MemoryAccess;
  chat: ChatAccess;
  scopes: readonly McpAccessScope[];
  signal: AbortSignal;
  guide: string;
}

const scheduleError =
  "Unknown timezone or schedule. Use an IANA timezone such as Europe/Paris and 5-field crons.";
function missing(resource: "bot" | "channel" | "routine" | "skill") {
  return `No ${resource} with this id in this space. Call list_${resource}s for the ids.`;
}

function notFound(error: unknown) {
  return (
    (error instanceof IsolationError && error.message === RESOURCE_NOT_FOUND) ||
    (error instanceof ORPCError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN"))
  );
}

function errorMessage(tool: Name, error: unknown): string {
  if (error instanceof ToolError) return error.message;
  if (notFound(error)) {
    switch (tool) {
      case "update_channel":
        return missing("channel");
      case "update_routine":
        return missing("routine");
      case "read_skill":
      case "update_skill":
        return missing("skill");
      default:
        return missing("bot");
    }
  }
  if (error instanceof ORPCError) {
    switch (error.code) {
      case "BAD_REQUEST":
        if (
          (tool === "create_routine" || tool === "update_routine") &&
          error.message === "Enter a valid cron expression."
        )
          return scheduleError;
        // Only fixed validation messages may cross the MCP boundary.
        if (
          error.message === "Add a schedule, webhook, GitHub, or message trigger" ||
          error.message === "This one-shot already ran." ||
          error.message === "Skill content must be at most 100000 characters."
        )
          return error.message;
        return "Invalid request.";
      case "CONFLICT":
        return tool === "create_skill" || tool === "update_skill"
          ? "A skill with this name already exists. Change it with update_skill, or choose another name."
          : "Configuration conflict.";
      case "UNAUTHORIZED":
        return "Authorization required.";
      case "TOO_MANY_REQUESTS":
        return "Too many requests. Try again later.";
    }
  }
  getLogger().error(`mcp tool ${tool} failed`);
  return "Tangow couldn’t complete the request.";
}

function checkMembers(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new ToolError("botIds must be distinct");
}

function asChannel(group: Group) {
  const bots = group.members.map(({ botId, name }) => ({ id: botId, name }));
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    bots,
    leadBotId: groupLeadBotId(bots, group.leadBotId) ?? null,
  };
}

async function withBody(client: Client, saved: AgentSkill) {
  const entry = (await client.agentSkills.list()).find((item) => item.id === saved.id);
  if (!entry) throw new IsolationError();
  const parsed = parseSkillMd(saved.content);
  return { ...entry, body: "error" in parsed ? saved.content : parsed.body.trim() };
}

export function registerTools(context: McpToolContext): void {
  const { server, router, actor, scopes, memory, guide } = context;
  const connect = (as: Actor, signal: AbortSignal) =>
    createRouterClient(router, { context: { actor: as, signal, viaMcp: true } });

  function register<K extends Name>(
    name: K,
    output: z.ZodType,
    call: (client: Client, input: Input<K>, ctx: ToolContext) => Promise<unknown>,
  ) {
    const { description, annotations, input } = TOOLS[name];
    const outputSchema = z.object({ result: output });
    server.registerTool(
      name,
      { description, annotations, inputSchema: input, outputSchema },
      async (raw: unknown, ctx: ServerContext): Promise<CallToolResult> => {
        try {
          const args = raw as Input<K>;
          if (name.startsWith("update_") && Object.keys(args).length === 1)
            throw new ToolError("Give at least one field to change.");
          const signal = AbortSignal.any([context.signal, ctx.mcpReq.signal]);
          const result = await call(connect(actor, signal), args, {
            actor,
            memory,
            signal,
            connect,
          });
          const structuredContent = outputSchema.parse({ result });
          return {
            structuredContent,
            content: [{ type: "text", text: JSON.stringify(structuredContent) }],
          };
        } catch (error) {
          return { isError: true, content: [{ type: "text", text: errorMessage(name, error) }] };
        }
      },
    );
  }
  if (scopes.includes(MCP_MEMORY_SCOPE)) {
    register("ask_memory", answer, (_client, input, ctx) => askMemory(ctx, input.question));
    register("read_messages", messages, (_client, input, ctx) => readMessages(ctx, input));
  }
  if (scopes.includes(MCP_CHAT_SCOPE)) {
    register("send_message", turn, (_, input, ctx) =>
      sendMessage({ ...ctx, ...context.chat }, input),
    );
    register("wait_for_reply", turn, (_, input, ctx) =>
      waitForReply({ ...ctx, ...context.chat }, input.runId),
    );
    register("stop_work", turn, (_, input, ctx) =>
      stopWork({ ...ctx, ...context.chat }, input.runId),
    );
  }
  if (!scopes.includes(MCP_CONFIGURE_SCOPE)) return;

  register("list_bots", bot.array(), (client) => client.bots.list());
  register("create_bot", bot, async (client, input, ctx) => {
    await primaryBot(ctx);
    return client.bots.create(input);
  });
  register("update_bot", bot, (client, input) => client.bots.update(input));

  register("list_channels", channel.array(), async (client) =>
    (await client.groups.list()).map(asChannel),
  );
  register("create_channel", channel, async (client, input) => {
    checkMembers(input.botIds);
    return asChannel(await client.groups.create(input));
  });
  register("update_channel", channel, async (client, { channelId: groupId, ...change }) => {
    if (change.botIds) checkMembers(change.botIds);
    if (change.leadBotId) {
      const ids =
        change.botIds ?? (await client.groups.get({ groupId })).members.map((m) => m.botId);
      if (!ids.includes(change.leadBotId))
        throw new ToolError(
          "leadBotId must be one of the channel's bots. Send botIds with this bot added, or choose a bot of the channel.",
        );
    }
    try {
      return asChannel(await client.groups.update({ groupId, ...change }));
    } catch (error) {
      // The router hides both inaccessible channels and unavailable members.
      if (notFound(error)) {
        const current = await client.groups.get({ groupId });
        if (!current.canManage)
          throw new ToolError("Only the creator of this channel can change it.");
        if (change.botIds) throw new ToolError(missing("bot"));
      }
      throw error;
    }
  });

  register("list_routines", routine.array(), (client, input) => client.routines.list(input));
  register("create_routine", routine, async (client, input) => {
    if (!input.crons.length && !input.webhookEnabled && !input.githubEnabled)
      throw new ToolError(
        "Give at least one schedule in crons, or set webhookEnabled or githubEnabled to true.",
      );
    if (input.timezone && !isValidTimezone(input.timezone)) throw new ToolError(scheduleError);
    const zone =
      input.timezone ?? (await readUserTimeContext(memory.prisma, actor.userId)).timezone;
    return client.routines.create({
      ...input,
      timezone: zone && isValidTimezone(zone) ? zone : "UTC",
    });
  });
  register("update_routine", routine, (client, input) => {
    if (input.timezone && !isValidTimezone(input.timezone)) throw new ToolError(scheduleError);
    return client.routines.update(input);
  });

  register("list_skills", skillSummary.array(), async (client, input) => {
    if (input.botId) await client.bots.get({ botId: input.botId });
    return client.agentSkills.list(input);
  });
  register("read_skill", skill, async (client, input) =>
    withBody(client, await client.agentSkills.get(input)),
  );
  register("create_skill", skill, async (client, input) =>
    withBody(client, await client.agentSkills.create(input)),
  );
  register("update_skill", skill, async (client, input) => {
    const current = await client.agentSkills.get({ skillId: input.skillId });
    if (current.readOnly)
      throw new ToolError("This skill is read-only. Create a skill under another name instead.");
    return withBody(client, await client.agentSkills.update(input));
  });
  const { description, annotations, input } = TOOLS.get_team_design_guide;
  server.registerTool(
    "get_team_design_guide",
    { description, annotations, inputSchema: input },
    async (): Promise<CallToolResult> => ({ content: [{ type: "text", text: guide }] }),
  );
}
