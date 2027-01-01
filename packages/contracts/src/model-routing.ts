import * as z from "zod";
import { ThinkingLevelSchema } from "./ids.js";

export const ModelCategorySchema = z.enum(["fast", "everyday", "complex"]);
export type ModelCategory = z.infer<typeof ModelCategorySchema>;

export const ModelCategoryAssignmentSchema = z.object({
  category: ModelCategorySchema,
  provider: z.string(),
  modelId: z.string(),
  thinkingLevel: ThinkingLevelSchema.nullable().optional(),
});
export type ModelCategoryAssignment = z.infer<typeof ModelCategoryAssignmentSchema>;

export const AgentHarnessSchema = z.enum(["pi-native", "claude-code", "codex"]);
export type AgentHarness = z.infer<typeof AgentHarnessSchema>;
export const ClaudeCodeAliasSchema = z.enum(["sonnet", "opus", "haiku"]);
export const ClaudeCodeModelSchema = z.enum(["auto", ...ClaudeCodeAliasSchema.options]);
export type ClaudeCodeModel = z.infer<typeof ClaudeCodeModelSchema>;
export const CLAUDE_CODE_PROVIDER = "claude-code";
export const CLAUDE_AUTO_REQUIRES_DECISION = "Claude Code Auto requires a Decision Model.";
/** The Codex harness runs on the member's ChatGPT connection, which Pi signs in as `openai-codex`. */
export const CODEX_PROVIDER = "codex";
export const CODEX_CONNECTION_PROVIDER = "openai-codex";
export const CLAUDE_SIGN_IN_REQUIRED = "Connect Claude in Connections.";
export const CODEX_SIGN_IN_REQUIRED = "Connect ChatGPT in Connections.";
/** Compaction and the team chat judge call a model directly: a Codex pin runs there on its ChatGPT connection. */
export function directModelProvider(provider: string) {
  return provider === CODEX_PROVIDER ? CODEX_CONNECTION_PROVIDER : provider;
}

const HarnessDescriptorSchema = z.object({
  id: AgentHarnessSchema,
  label: z.string(),
  auth: z.enum(["connections", "claude-cli", "none"]),
  capabilities: z.array(z.string()),
  // Connected harnesses expand the caller's existing provider catalog.
  models: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("connected") }),
    z.object({
      kind: z.literal("managed"),
      defaultModel: z.string(),
      options: z.array(z.object({ id: z.string(), label: z.string() })),
      /** Levels the harness CLI accepts. */
      thinkingLevels: z.array(ThinkingLevelSchema).optional(),
      /** What the CLI uses when no level is set; absent when it depends on the model. */
      defaultThinkingLevel: ThinkingLevelSchema.optional(),
    }),
  ]),
  auto: z.enum(["available", "requires-decision", "unsupported"]),
  usedByBot: z.boolean(),
});
export type HarnessDescriptor = z.infer<typeof HarnessDescriptorSchema>;

// The previous routing response only supplied the Claude Auto flag.
export const piChoices = {
  label: "Pi",
  auth: "connections",
  models: { kind: "connected" },
} satisfies Pick<HarnessDescriptor, "label" | "auth" | "models">;

/** `claude --effort` values in the pinned CLI. */
export const CLAUDE_CODE_THINKING_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

export const claudeCodeChoices = {
  label: "Claude Code",
  auth: "claude-cli",
  models: {
    kind: "managed",
    defaultModel: "sonnet",
    thinkingLevels: [...CLAUDE_CODE_THINKING_LEVELS],
    defaultThinkingLevel: "medium",
    options: ClaudeCodeAliasSchema.options.map((id) => ({
      id,
      label: id.charAt(0).toUpperCase() + id.slice(1),
    })),
  },
} satisfies Pick<HarnessDescriptor, "label" | "auth" | "models">;

export const ModelRoutingSchema = z.object({
  harnesses: z.array(HarnessDescriptorSchema).optional(),
  harness: AgentHarnessSchema.optional(),
  auto: z.boolean(),
  claudeAutoAvailable: z.boolean(),
  categories: z.array(ModelCategoryAssignmentSchema),
});
export type ModelRouting = z.infer<typeof ModelRoutingSchema>;

export const RunModelDecisionSchema = z.object({
  mode: z.enum(["fixed", "auto", "category"]),
  requestedCategory: ModelCategorySchema.optional(),
  category: ModelCategorySchema.optional(),
  provider: z.string(),
  modelId: z.string(),
  thinkingLevel: ThinkingLevelSchema.nullable().optional(),
  fallback: z
    .enum([
      "no_decision_provider",
      "decision_failed",
      "category_unassigned",
      "capability_mismatch",
      "legacy_call",
    ])
    .optional(),
});
export type RunModelDecision = z.infer<typeof RunModelDecisionSchema>;
