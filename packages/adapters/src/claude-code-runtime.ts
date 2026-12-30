import type { Writable } from "node:stream";
import type { AgentInputImage, AgentRuntime } from "@tangow/adapter-kit";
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

const endSchema = z.object({ type: z.literal("result") });

const initSchema = z.object({ type: z.literal("system"), subtype: z.literal("init") });

/**
 * Each content block of a model response arrives as its own event, repeating the response id. Its
 * usage is a snapshot from the start of the response.
 */
const assistantSchema = z.object({
  type: z.literal("assistant"),
  message: z.object({
    id: z.string(),
    model: z.string().optional(),
    content: z.array(z.unknown()),
    usage: usageSchema.optional(),
  }),
});

const WEB_SEARCH = "WebSearch";

const searchSchema = z.object({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.literal(WEB_SEARCH),
  input: z.record(z.string(), z.unknown()),
});

const toolResultsSchema = z.object({
  type: z.literal("user"),
  message: z.object({ content: z.array(z.unknown()) }),
});

const toolResultSchema = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  content: z.unknown(),
  is_error: z.boolean().nullish(),
});

/** The provider's own stream: its `message_delta` updates the usage to the response's final count. */
const counts = z.record(z.string(), z.unknown());
const streamSchema = z.object({
  type: z.literal("stream_event"),
  event: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("message_start"),
      message: z.object({ id: z.string(), model: z.string().optional(), usage: counts.optional() }),
    }),
    z.object({ type: z.literal("message_delta"), usage: counts }),
  ]),
});

/** A count the delta leaves out or nulls keeps its value from the start of the response. */
const present = (usage: Record<string, unknown> = {}) =>
  Object.fromEntries(Object.entries(usage).filter(([, value]) => value != null));

/** Claude reports cached prompt tokens apart; a run's input counts them. */
function tokens(usage: z.infer<typeof usageSchema>) {
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: usage.input_tokens + cacheRead + cacheWrite,
    outputTokens: usage.output_tokens,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  };
}

/** Claude reads a user turn written while it works with its next model request. */
function send(input: Writable, text: string, images: AgentInputImage[] | undefined) {
  const content = [
    { type: "text", text },
    ...base64Images(images).map(({ mimeType, data }) => ({
      type: "image",
      source: { type: "base64", media_type: mimeType, data },
    })),
  ];
  const line = `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
  // Called with an error when the CLI is gone.
  return new Promise<void>((resolve) => input.write(line, () => resolve()));
}

export function createClaudeCodeRuntime(dataDir: string, trace?: WorkerTrace): AgentRuntime {
  return createCliRuntime({
    declaration: CLAUDE_CODE_HARNESS,
    webSearch: WEB_SEARCH,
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
    async start(
      home,
      { cwd, mcpUrl, instructions, prompt, images, model, maxTurns, webSearch },
      trace,
    ) {
      const effort = cliEffort(model, claudeCodeChoices.models.thinkingLevels);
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
          // Files and commands stay with Tangow's own tools: a search only reads.
          "--tools",
          webSearch ? WEB_SEARCH : "",
          "--allowedTools",
          webSearch ? `mcp__tangow,${WEB_SEARCH}` : "mcp__tangow",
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
          "--include-partial-messages",
        ],
        cwd,
        model.apiKey,
      );
      const input = child.stdin;
      void send(input, prompt, images);
      let response: { id: string; model?: string; usage?: Record<string, unknown> } | undefined;
      // A message read after the final answer gets a turn, and a result, of its own.
      const texts: string[] = [];
      const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      const read = (event: unknown) => {
        if (initSchema.safeParse(event).success) trace.started();
        const stream = streamSchema.safeParse(event);
        if (stream.success) {
          const update = stream.data.event;
          if (update.type === "message_start") response = update.message;
          else if (response) {
            const usage = usageSchema.safeParse({
              ...present(response.usage),
              ...present(update.usage),
            });
            if (usage.success) trace.output(response.id, response.model, [], tokens(usage.data));
          }
          return null;
        }
        const block = assistantSchema.safeParse(event);
        if (block.success) {
          const { id, model, content, usage } = block.data.message;
          trace.output(id, model, content, usage && tokens(usage));
          for (const part of content) {
            const search = searchSchema.safeParse(part);
            if (search.success) trace.searchStarted(search.data.id, search.data.input);
          }
          return null;
        }
        const read = toolResultsSchema.safeParse(event);
        if (read.success) {
          for (const part of read.data.message.content) {
            const { data } = toolResultSchema.safeParse(part);
            if (!data) continue;
            const { tool_use_id: id, content, is_error: isError } = data;
            const output = typeof content === "string" ? content : JSON.stringify(content ?? "");
            trace.resultRead(id, output, isError === true);
          }
          return null;
        }
        // Failed or not, a result ends the turn. Closing the input ends the CLI, which first answers
        // any message still waiting in it.
        if (endSchema.safeParse(event).success) input.end();
        const result = resultSchema.safeParse(event);
        if (!result.success || result.data.result?.startsWith("Not logged in ·")) return null;
        const { result: text, usage } = result.data;
        if (text) texts.push(text);
        if (usage) {
          const counted = tokens(usage);
          for (const key of Object.keys(total) as Array<keyof typeof total>)
            total[key] += counted[key];
        }
        return { text: texts.join("\n\n"), last: text ?? "", usage: usage && { ...total } };
      };
      return { child, read, send: (text, images) => send(input, text, images) };
    },
  });
}
