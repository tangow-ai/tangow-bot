import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { RouterClient } from "@orpc/server";
import { createRouterClient, ORPCError } from "@orpc/server";
import type { Actor } from "@tangow/contracts";
import {
  CreateAgentSkillInput,
  CreateBotInput,
  CreateGroupInput,
  CreateRoutineInput,
  ListAgentSkillsInput,
  ListRoutinesInput,
  UpdateAgentSkillInput,
  UpdateBotInput,
  UpdateGroupInput,
  UpdateRoutineInput,
} from "@tangow/contracts";
import { MODEL_PROVIDER_NOT_CONNECTED_MESSAGE } from "@tangow/core";
import { IsolationError, RESOURCE_NOT_FOUND } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import type { z } from "zod";
import type { createRouter } from "../router.js";
import {
  EmptyInput,
  McpBotResult,
  McpBotsResult,
  McpGroupResult,
  McpGroupsResult,
  McpRoutineResult,
  McpRoutinesResult,
  McpSkillResult,
  McpSkillsResult,
} from "./schemas.js";

type Router = ReturnType<typeof createRouter>;
type Client = RouterClient<Router>;

export interface McpToolContext {
  server: McpServer;
  router: Router;
  actor: Actor;
  /** Aborts when the HTTP request does. */
  signal: AbortSignal;
  guide: string;
}

const COULD_NOT_COMPLETE = "Tangow couldn’t complete the request.";

/** Safe, fixed text for every failure: raw exceptions and their arguments never reach the agent. */
export function toolErrorMessage(tool: string, error: unknown): string {
  if (error instanceof IsolationError && error.message === RESOURCE_NOT_FOUND) {
    return "Resource not found";
  }
  if (error instanceof ORPCError) {
    switch (error.code) {
      case "BAD_REQUEST":
        return tool === "update_bot" && error.message === MODEL_PROVIDER_NOT_CONNECTED_MESSAGE
          ? "Connect that model provider in Tangow, then retry."
          : "Invalid request.";
      case "NOT_FOUND":
      case "FORBIDDEN":
        return "Resource not found";
      case "CONFLICT":
        return "Configuration conflict.";
      case "UNAUTHORIZED":
        return "Authorization required.";
      case "TOO_MANY_REQUESTS":
        return "Too many requests. Try again later.";
    }
  }
  return COULD_NOT_COMPLETE;
}

function isExpectedFailure(error: unknown): boolean {
  return (
    (error instanceof IsolationError && error.message === RESOURCE_NOT_FOUND) ||
    (error instanceof ORPCError &&
      [
        "BAD_REQUEST",
        "NOT_FOUND",
        "FORBIDDEN",
        "CONFLICT",
        "UNAUTHORIZED",
        "TOO_MANY_REQUESTS",
      ].includes(error.code))
  );
}

function failure(tool: string, error: unknown): CallToolResult {
  if (!isExpectedFailure(error)) getLogger().error(`mcp tool ${tool} failed`);
  return { isError: true, content: [{ type: "text", text: toolErrorMessage(tool, error) }] };
}

interface RpcTool<I extends z.ZodType, O extends z.ZodType> {
  name: string;
  description: string;
  input: I;
  output: O;
  call: (client: Client, input: z.output<I>) => Promise<unknown>;
}

function rpcTool<I extends z.ZodType, O extends z.ZodType>(def: RpcTool<I, O>) {
  return def;
}

/** Table order is registration order: clients and tests identify the tools by name. */
const RPC_TOOLS = [
  rpcTool({
    name: "list_bots",
    description: "List bots.",
    input: EmptyInput,
    output: McpBotsResult,
    call: (client) => client.bots.list(),
  }),
  rpcTool({
    name: "create_bot",
    description: "Create a bot.",
    input: CreateBotInput,
    output: McpBotResult,
    call: (client, input) => client.bots.create(input),
  }),
  rpcTool({
    name: "update_bot",
    description: "Update a bot.",
    input: UpdateBotInput,
    output: McpBotResult,
    call: (client, input) => client.bots.update(input),
  }),
  rpcTool({
    name: "list_groups",
    description: "List groups.",
    input: EmptyInput,
    output: McpGroupsResult,
    call: (client) => client.groups.list(),
  }),
  rpcTool({
    name: "create_group",
    description: "Create a group.",
    input: CreateGroupInput,
    output: McpGroupResult,
    call: (client, input) => client.groups.create(input),
  }),
  rpcTool({
    name: "update_group",
    description: "Update a group.",
    input: UpdateGroupInput,
    output: McpGroupResult,
    call: (client, input) => client.groups.update(input),
  }),
  rpcTool({
    name: "list_routines",
    description: "List routines for a bot.",
    input: ListRoutinesInput,
    output: McpRoutinesResult,
    call: (client, input) => client.routines.list(input),
  }),
  rpcTool({
    name: "create_routine",
    description: "Create a routine.",
    input: CreateRoutineInput,
    output: McpRoutineResult,
    call: (client, input) => client.routines.create(input),
  }),
  rpcTool({
    name: "update_routine",
    description: "Update a routine.",
    input: UpdateRoutineInput,
    output: McpRoutineResult,
    call: (client, input) => client.routines.update(input),
  }),
  rpcTool({
    name: "list_agent_skills",
    description: "List skills.",
    input: ListAgentSkillsInput,
    output: McpSkillsResult,
    call: (client, input) => client.agentSkills.list(input),
  }),
  rpcTool({
    name: "create_agent_skill",
    description: "Create a skill.",
    input: CreateAgentSkillInput,
    output: McpSkillResult,
    call: (client, input) => client.agentSkills.create(input),
  }),
  rpcTool({
    name: "update_agent_skill",
    description: "Update a skill.",
    input: UpdateAgentSkillInput,
    output: McpSkillResult,
    call: (client, input) => client.agentSkills.update(input),
  }),
];

export function registerTools({ server, router, actor, signal, guide }: McpToolContext): void {
  for (const tool of RPC_TOOLS) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.input, outputSchema: tool.output },
      async (input: unknown, extra: { signal: AbortSignal }): Promise<CallToolResult> => {
        try {
          const client = createRouterClient(router, {
            context: {
              actor,
              signal: AbortSignal.any([signal, extra.signal]),
            },
          });
          const structuredContent = tool.output.parse({
            result: await tool.call(client, input as never),
          }) as Record<string, unknown>;
          return {
            structuredContent,
            content: [{ type: "text", text: JSON.stringify(structuredContent) }],
          };
        } catch (error) {
          return failure(tool.name, error);
        }
      },
    );
  }
  server.registerTool(
    "get_team_design_guide",
    { description: "Read the Tangow team design guide.", inputSchema: EmptyInput },
    async (): Promise<CallToolResult> => ({ content: [{ type: "text", text: guide }] }),
  );
}
