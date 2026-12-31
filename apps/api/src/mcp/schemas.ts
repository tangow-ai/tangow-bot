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

export const ReadConversationInput = z.object({
  before: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Reads the messages before this one: a message id, or the last olderCursor."),
  limit: z.number().int().min(1).max(50).default(10),
  maxChars: z.number().int().min(200).max(20_000).default(1_500).describe("Per message."),
});
export const WaitForReplyInput = z.object({
  cursor: z.number().int().min(-1).describe("The cursor of the last result."),
  timeoutSeconds: z.number().int().min(1).max(45).default(20),
});
export const SendMessageInput = z.object({
  text: z.string().trim().min(1).max(8_000),
  requestId: z
    .string()
    .min(1)
    .max(100)
    .describe("A new value for each message. Repeat it only to retry the same message."),
  waitSeconds: z.number().int().min(0).max(45).default(20),
});

export const McpMessage = z.object({
  id: z.string(),
  from: z.enum(["user", "bot"]),
  text: z.string(),
  truncated: z.boolean(),
  attachments: z.array(z.string()).optional(),
  at: z.string(),
});
export const McpPending = z.object({
  kind: z.enum(["question", "approval", "secret", "takeover"]),
  text: z.string(),
  options: z.array(z.string()).optional(),
  answerWith: z.enum(["send_message", "tangow_app"]),
});
export const McpTurn = z.object({
  state: z.enum(["idle", "working", "waiting", "failed"]),
  messages: z.array(McpMessage),
  cursor: z.number().int(),
  pending: McpPending.optional(),
});
export const McpSent = McpTurn.extend({ delivered: z.boolean() });
export const McpConversation = McpTurn.extend({ olderCursor: z.string().nullable() });

export const McpTurnResult = result(McpTurn);
export const McpSentResult = result(McpSent);
export const McpConversationResult = result(McpConversation);
export const McpStoppedResult = result(z.object({ stopped: z.literal(true) }));
