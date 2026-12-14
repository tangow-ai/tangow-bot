import type { AgentRuntime } from "@tangow/adapter-kit";
import { CLAUDE_CODE_HARNESS } from "@tangow/adapter-kit";
import { ClaudeCodeAliasSchema, claudeCodeChoices } from "@tangow/contracts";
import { z } from "zod";
import { claudeProfile, SIGN_IN_REQUIRED, startClaude } from "./claude-code-auth.js";
import { cliEffort, createCliRuntime } from "./cli-runtime.js";
import { base64Images } from "./runtime-worker/guest-input.js";
import type { WorkerTrace } from "./runtime-worker/runtime.js";

const usageSchema = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
  cache_read_input_tokens: z.number().nullish(),
  cache_creation_input_tokens: z.number().nullish(),
});

const resultSchema = z.object({
  type: z.literal("result"),
  is_error: z.literal(false),
  result: z.string().optional(),
  usage: usageSchema.optional(),
});

const initSchema = z.object({ type: z.literal("system"), subtype: z.literal("init") });

/** Each content block of a model response arrives as its own event, repeating the response id. */
const assistantSchema = z.object({
  type: z.literal("assistant"),
  message: z.object({
    id: z.string(),
    model: z.string().optional(),
    content: z.array(z.unknown()),
    usage: usageSchema.optional(),
  }),
});

export function createClaudeCodeRuntime(dataDir: string, trace?: WorkerTrace): AgentRuntime {
  return createCliRuntime({
    declaration: CLAUDE_CODE_HARNESS,
    trace,
    failed: "Claude Code could not complete the run. Check your Claude connection in Connections.",
    helperStopped: "Claude Code helper stopped.",
    async authorize(request, userId) {
      if (
        !userId ||
        request.model.provider !== "anthropic" ||
        !ClaudeCodeAliasSchema.safeParse(request.model.id).success
      )
        throw new Error(SIGN_IN_REQUIRED);
      const home = request.model.apiKey ? null : await claudeProfile(dataDir, userId);
      if (!home && !request.model.apiKey) throw new Error(SIGN_IN_REQUIRED);
      return home;
    },
    async start(home, { cwd, mcpUrl, instructions, prompt, images, model, maxTurns }) {
      const effort = cliEffort(model, claudeCodeChoices.models.thinkingLevels);
      const content = [
        { type: "text", text: prompt },
        ...base64Images(images).map(({ mimeType, data }) => ({
          type: "image",
          source: { type: "base64", media_type: mimeType, data },
        })),
      ];
      const child = startClaude(
        home ?? cwd,
        [
          "--print",
          "--restricted",
          "--no-session-persistence",
          "--setting-sources",
          "",
          "--disable-slash-commands",
          "--strict-mcp-config",
          "--mcp-config",
          JSON.stringify({ mcpServers: { tangow: { type: "http", url: mcpUrl } } }),
          "--tools",
          "",
          "--allowedTools",
          "mcp__tangow",
          "--permission-mode",
          "dontAsk",
          "--model",
          model.id,
          ...(effort ? ["--effort", effort] : []),
          "--max-turns",
          String(maxTurns),
          "--system-prompt-file",
          instructions,
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--verbose",
        ],
        cwd,
        model.apiKey,
      );
      child.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
      return child;
    },
    createReader(trace) {
      return (event) => {
        if (initSchema.safeParse(event).success) trace.started();
        const response = assistantSchema.safeParse(event);
        if (response.success) {
          const { id, model, content, usage } = response.data.message;
          const cacheRead = usage?.cache_read_input_tokens ?? 0;
          const cacheWrite = usage?.cache_creation_input_tokens ?? 0;
          trace.output(
            id,
            model,
            content,
            usage && {
              inputTokens: usage.input_tokens + cacheRead + cacheWrite,
              outputTokens: usage.output_tokens,
              cacheReadTokens: cacheRead,
              cacheWriteTokens: cacheWrite,
            },
          );
          return null;
        }
        const result = resultSchema.safeParse(event);
        if (!result.success || result.data.result?.startsWith("Not logged in ·")) return null;
        const { result: text, usage } = result.data;
        return {
          text: text ?? "",
          usage: usage && {
            // Claude reports cached prompt tokens apart; a run's input counts them.
            inputTokens:
              usage.input_tokens +
              (usage.cache_read_input_tokens ?? 0) +
              (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
            cacheReadTokens: usage.cache_read_input_tokens ?? undefined,
            cacheWriteTokens: usage.cache_creation_input_tokens ?? undefined,
          },
        };
      };
    },
  });
}
