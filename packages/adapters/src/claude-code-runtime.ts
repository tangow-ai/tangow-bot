import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRunRequest, AgentRuntime, SubagentLog } from "@tangow/adapter-kit";
import { CLAUDE_CODE_HARNESS, TANGOW_TOOL_PREFIX } from "@tangow/adapter-kit";
import {
  CLAUDE_AUTO_REQUIRES_DECISION,
  ClaudeCodeAliasSchema,
  ClaudeCodeModelSchema,
} from "@tangow/contracts";
import type { HelperProfile } from "@tangow/core";
import { secretRedactor } from "@tangow/core";
import { z } from "zod";
import { stripModelControlTokens } from "./agent-text-policy.js";
import { isFailedToolResult, isToolPauseResult } from "./approval-effect.js";
import {
  helperCallOf,
  helperInstructions,
  helperModel,
  helperProfileOf,
  isBackgroundHelperTool,
  isHelperTool,
} from "./builtin-tools.js";
import { claudeProfile, SIGN_IN_REQUIRED, startClaude } from "./claude-code-auth.js";
import { redactTranscript } from "./connector-safety.js";
import { loadCatalogEntry } from "./lazy-tool-catalog.js";
import type { ModelRouteClassification } from "./model-selection.js";
import { eventPipe } from "./runtime-worker/event-pipe.js";
import {
  agentTools,
  availableHelpers,
  keepsEntry,
  mainBotRule,
  startable,
  withHelperChoice,
} from "./runtime-worker/guest-input.js";
import { WORKER_LIMITS } from "./runtime-worker/limits.js";
import { tangowMcpHandler } from "./tangow-mcp.js";

export function resolveClaudeModel(selection: string, classification?: ModelRouteClassification) {
  const model = ClaudeCodeModelSchema.parse(selection);
  if (model !== "auto") return { id: model };
  if (!classification || classification.fallback === "no_decision_provider")
    return { error: CLAUDE_AUTO_REQUIRES_DECISION };
  if (!classification.category)
    return {
      error:
        "The Decision Model could not choose a Claude model. Try again or choose a model manually.",
    };
  const aliases = { fast: "haiku", everyday: "sonnet", complex: "opus" } as const;
  return { id: aliases[classification.category] };
}

const resultSchema = z.object({
  type: z.literal("result"),
  is_error: z.literal(false),
  result: z.string().optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
    })
    .optional(),
});
const failed = "Claude Code could not complete the run. Check your Claude Code sign-in in Models.";

type Agent = { task: string; instructions: string; profile?: HelperProfile; log?: SubagentLog };

/** The CLI talks directly to Claude. Only the authenticated controller can run Tangow tools.
 * No host shell, filesystem, hooks, project configuration or model credentials are exposed. */
export function createClaudeCodeRuntime(dataDir: string): AgentRuntime {
  const running = new Map<string, AbortController>();
  return {
    describe: () => ({
      id: "claude-code",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { streaming: true, tools: true, scripted: false, compaction: false },
    }),
    async abort(id) {
      running.get(id)?.abort();
    },
    async *run(request, context) {
      if (
        !context?.userId ||
        request.model.provider !== "anthropic" ||
        !ClaudeCodeAliasSchema.safeParse(request.model.id).success
      )
        throw new Error(SIGN_IN_REQUIRED);
      const home = await claudeProfile(dataDir, context.userId);
      if (!home) throw new Error(SIGN_IN_REQUIRED);
      const stop = new AbortController();
      const signal = context.signal ? AbortSignal.any([stop.signal, context.signal]) : stop.signal;
      running.set(request.runId, stop);
      const events = eventPipe();
      const work = execute(home, request, events, stop, signal).then(
        () => events.end(),
        (err) => events.end(err),
      );
      try {
        for (;;) {
          const event = await events.next();
          if (!event) return;
          yield event;
        }
      } finally {
        stop.abort();
        events.drain();
        await work;
        running.delete(request.runId);
      }
    },
  };
}

async function execute(
  home: string,
  request: AgentRunRequest,
  events: ReturnType<typeof eventPipe>,
  stop: AbortController,
  signal: AbortSignal,
) {
  const seen: string[] = [];
  let paused = false,
    calls = 0,
    helpers = 0,
    active = 0;
  const clean = (text: string) => secretRedactor([...(request.secrets ?? [])])(text);
  const rootRule = mainBotRule(request, CLAUDE_CODE_HARNESS);
  const profiles = startable(request, CLAUDE_CODE_HARNESS);
  async function delegate(callId: string, args: Record<string, unknown>) {
    if (
      !request.startSubagent ||
      active >= WORKER_LIMITS.helpersInParallel ||
      helpers >= WORKER_LIMITS.helpersPerAttempt
    )
      throw new Error("Helper unavailable");
    helpers++;
    active++;
    try {
      const call = helperCallOf(args);
      const profile = helperProfileOf(request.helperProfiles, call);
      const background =
        profile?.executionMode === "async" ||
        (profile?.executionMode !== "sync" && call.background);
      const { model, modelDecision } = await helperModel(request, call);
      const brief = {
        callId,
        name: call.name,
        task: call.task,
        args: { ...args, background },
        model,
        modelDecision,
        profile,
      };
      if (background) {
        if (!request.startHelper) throw new Error("Background helpers are unavailable");
        return await request.startHelper(brief);
      }
      const log = await request.startSubagent(brief);
      try {
        const { text, usage } = await turn({
          task: call.task,
          profile,
          log,
          instructions: helperInstructions(call.name, profile?.instructions, call.instructions),
        });
        if (text) await log.text(text);
        await log.finish({ status: "completed", result: text, usage });
        return text;
      } catch (error) {
        await log.abandon("Claude Code helper stopped.");
        throw error;
      }
    } finally {
      active--;
    }
  }
  async function turn(agent: Agent) {
    signal.throwIfAborted();
    const helper = Boolean(agent.log || request.helper);
    const rule = agent.profile ?? rootRule;
    const tools = agentTools(request.tools, CLAUDE_CODE_HARNESS, rule)
      .filter(
        (tool) => !helper || (request.helper ? isBackgroundHelperTool : isHelperTool)(tool.name),
      )
      .map((tool) => ({
        ...tool,
        catalog: undefined,
        inputSchema:
          tool.name === "run_subagent" && profiles.length
            ? withHelperChoice(tool.inputSchema, profiles)
            : tool.inputSchema,
      }));
    const handle = tangowMcpHandler(
      tools,
      {
        async emit(event) {
          signal.throwIfAborted();
          if (
            ++calls > WORKER_LIMITS.toolCallsPerAttempt ||
            Buffer.byteLength(JSON.stringify(event.args)) > WORKER_LIMITS.toolArgsBytes
          )
            throw new Error("Tool call limit exceeded");
          const entries = request.tools.find((tool) => tool.name === event.name)?.catalog;
          if (entries && !keepsEntry(rule)(loadCatalogEntry(entries, event.args)))
            throw new Error("Tool unavailable");
          await events.push(event);
        },
        async callTool(_, name, args, id) {
          signal.throwIfAborted();
          if (name === "run_subagent") return delegate(id, args);
          const run = agent.log?.executeTool ?? request.executeTool;
          if (!run) throw new Error("Tool unavailable");
          const started = Date.now();
          const result = await run(name, args, id);
          if (isToolPauseResult(result)) {
            paused = true;
            stop.abort();
          }
          await request.onToolCompleted?.({
            name,
            executionId: id,
            durationMs: Date.now() - started,
            paused: isToolPauseResult(result),
            ...(isFailedToolResult(result) ? { error: result.error } : { result }),
          });
          const steering = helper || paused ? [] : ((await request.claimSteering?.(seen)) ?? []);
          if (steering.length) {
            seen.push(...steering.map((m) => m.id));
            return { result, userMessages: steering.map((m) => m.text) };
          }
          return result;
        },
      },
      undefined,
      { nativeToolSearch: false },
    );
    const cwd = await mkdtemp(path.join(tmpdir(), "tangow-claude-"));
    const endpoint = `/${randomUUID()}`;
    const pending = new Set<Promise<void>>();
    const server = createServer((req, res) => {
      if (req.method !== "POST" || req.url !== endpoint || signal.aborted) {
        res.writeHead(404).end();
        return;
      }
      const work = (async () => {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > WORKER_LIMITS.guestFrameBytes) throw new Error("Request too large");
          chunks.push(chunk);
        }
        const reply = await handle(JSON.parse(Buffer.concat(chunks).toString()));
        res
          .writeHead(reply ? 200 : 202, { "content-type": "application/json" })
          .end(reply ? JSON.stringify(redactTranscript(reply, clean)) : undefined);
      })().catch(() => {
        res.writeHead(400).end();
      });
      pending.add(work);
      void work.finally(() => pending.delete(work));
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error(failed);
      const config = {
        mcpServers: {
          tangow: { type: "http", url: `http://127.0.0.1:${address.port}${endpoint}` },
        },
      };
      const instructions = path.join(cwd, "instructions.txt");
      await writeFile(
        instructions,
        clean(
          [
            agent.instructions,
            !helper && profiles.length ? availableHelpers(profiles) : "",
            `Use only ${TANGOW_TOOL_PREFIX}<name> tools. Commands and files belong to the Tangow computer.`,
          ]
            .filter(Boolean)
            .join("\n\n"),
        ),
        { mode: 0o600 },
      );
      const history = agent.log
        ? []
        : request.history.map(({ role, content }) => ({ role, content }));
      const prompt = [
        history.length
          ? `Prior conversation (historical context):\n${JSON.stringify(history)}`
          : "",
        agent.task,
      ]
        .filter(Boolean)
        .join("\n\n");
      const content: unknown[] = [{ type: "text", text: clean(prompt) }];
      if (!helper)
        for (const image of request.currentTurnImages ?? [])
          content.push({
            type: "image",
            source: {
              type: "base64",
              media_type: image.mimeType,
              data: Buffer.from(image.data).toString("base64"),
            },
          });
      signal.throwIfAborted();
      const child = startClaude(
        home,
        [
          "--print",
          "--restricted",
          "--no-session-persistence",
          "--setting-sources",
          "",
          "--disable-slash-commands",
          "--strict-mcp-config",
          "--mcp-config",
          JSON.stringify(config),
          "--tools",
          "",
          "--allowedTools",
          "mcp__tangow",
          "--permission-mode",
          "dontAsk",
          "--model",
          request.model.id,
          "--max-turns",
          String(
            helper ? WORKER_LIMITS.modelRequestsPerHelper : WORKER_LIMITS.modelRequestsPerAttempt,
          ),
          "--system-prompt-file",
          instructions,
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--verbose",
        ],
        cwd,
      );
      const cancel = () => child.kill("SIGKILL");
      signal.addEventListener("abort", cancel, { once: true });
      try {
        let stdout = "",
          last = "";
        child.stdout.setEncoding("utf8").on("data", (part) => {
          stdout += part;
          const lines = stdout.split("\n");
          stdout = lines.pop() ?? "";
          for (const line of lines) if (line.trim()) last = line;
          if (stdout.length > WORKER_LIMITS.modelRequestBytes) cancel();
        });
        child.stdin.end(
          `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`,
        );
        const [exit] = await once(child, "close");
        if (paused) return { text: "", usage: { inputTokens: 0, outputTokens: 0 } };
        signal.throwIfAborted();
        if (exit !== 0) throw new Error(failed);
        const result = resultSchema.safeParse(JSON.parse(stdout.trim() || last));
        if (!result.success || result.data.result?.startsWith("Not logged in ·"))
          throw new Error(failed);
        const { result: text, usage: u } = result.data;
        const usage = { inputTokens: u?.input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0 };
        if (u)
          await events.push({
            type: "usage",
            ...usage,
            provider: request.model.provider,
            model: request.model.id,
            cacheReadTokens: u.cache_read_input_tokens,
            cacheWriteTokens: u.cache_creation_input_tokens,
          });
        return { text: clean(stripModelControlTokens(text ?? "")), usage };
      } catch {
        signal.throwIfAborted();
        throw new Error(failed);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    } finally {
      server.close();
      server.closeAllConnections();
      await Promise.allSettled(pending);
      await rm(cwd, { recursive: true, force: true });
    }
  }
  const helper = request.helper;
  const profile =
    helper && helperProfileOf(request.helperProfiles, { helper: helper.profile ?? "" });
  const result = await turn({
    task: request.prompt,
    profile,
    instructions: helper
      ? helperInstructions(helper.name, profile?.instructions, helper.instructions)
      : (request.harnessAddendum ?? request.instructions),
  });
  if (!paused)
    await events.push({
      type: "done",
      text: result.text,
      privateFinalText: request.runRecap ? result.text : undefined,
    });
}
