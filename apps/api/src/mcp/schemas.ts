import {
  AgentSkillCatalogEntrySchema,
  AgentSkillSchema,
  BotSchema,
  GroupSchema,
  RoutineSchema,
} from "@tangow/contracts";
import { z } from "zod";

export const EmptyInput = z.object({});

/** Previews are derived from conversation text, which MCP clients never see. */
export const McpBotSchema = BotSchema.omit({ preview: true });
export const McpGroupSchema = GroupSchema.omit({ preview: true });

const result = <T extends z.ZodType>(schema: T) => z.object({ result: schema });

export const McpBotResult = result(McpBotSchema);
export const McpBotsResult = result(z.array(McpBotSchema));
export const McpGroupResult = result(McpGroupSchema);
export const McpGroupsResult = result(z.array(McpGroupSchema));
export const McpRoutineResult = result(RoutineSchema);
export const McpRoutinesResult = result(z.array(RoutineSchema));
export const McpSkillResult = result(AgentSkillSchema);
export const McpSkillsResult = result(z.array(AgentSkillCatalogEntrySchema));
