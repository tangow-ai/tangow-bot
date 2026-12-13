import type { ChildProcessByStdio } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import type {
  AgentInputImage,
  AgentRunModel,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
  HarnessDeclaration,
  SubagentLog,
} from "@tangow/adapter-kit";
import { TANGOW_TOOL_PREFIX } from "@tangow/adapter-kit";
import type { ThinkingLevel } from "@tangow/contracts";
import type { HelperProfile } from "@tangow/core";
import { secretRedactor } from "@tangow/core";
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
import { redactTranscript } from "./connector-safety.js";
import { loadCatalogEntry } from "./lazy-tool-catalog.js";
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

type CliResult = {
  text: string;
  usage?: Omit<Extract<AgentRuntimeEvent, { type: "usage" }>, "type" | "provider" | "model">;
};

type CliTurn = {
  cwd: string;
  mcpUrl: string;
  instructions: string;
  prompt: string;
  images: AgentInputImage[];
  model: AgentRunModel;
  maxTurns: number;
  signal: AbortSignal;
};

type Cli<Auth> = {
  declaration: HarnessDeclaration;
  failed: string;
  helperStopped: string;
  authorize(request: AgentRunRequest, userId?: string): Promise<Auth>;
  start(auth: Auth, turn: CliTurn): Promise<ChildProcessByStdio<Writable, Readable, null>>;
  createReader(): (event: unknown) => CliResult | null;
};

type Agent = { task: string; instructions: string; profile?: HelperProfile; log?: SubagentLog };

export function cliEffort({ thinkingLevel }: AgentRunModel, levels: readonly ThinkingLevel[]) {
  return thinkingLevel && levels.includes(thinkingLevel) ? thinkingLevel : null;
}

/** The CLI runs the model loop. Only the controller can execute Tangow tools. */
export function createCliRuntime<Auth>(cli: Cli<Auth>): AgentRuntime {
  const running = new Map<string, AbortController>();
  return {
    describe: () => ({
      id: cli.declaration.name,
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { streaming: true, tools: true, scripted: false, compaction: false },
    }),
    async abort(id) {
      running.get(id)?.abort();
    },
    async *run(request, context) {
      const auth = await cli.authorize(request, context?.userId);
      const stop = new AbortController();
      const signal = context?.signal ? AbortSignal.any([stop.signal, context.signal]) : stop.signal;
      running.set(request.runId, stop);
      const events = eventPipe();
      const work = execute(cli, auth, request, events, stop, signal).then(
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

async function runCli<Auth>(cli: Cli<Auth>, auth: Auth, turn: CliTurn) {
  const { signal } = turn;
  signal.throwIfAborted();
  const child = await cli.start(auth, turn);
  const cancel = () => child.kill("SIGKILL");
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const read = cli.createReader();
    let result = null as CliResult | null;
    let stdout = "";
    // Progress or log lines after the result must not erase it.
    const consume = (line: string) => {
      if (!line.trim()) return;
      try {
        result = read(JSON.parse(line)) ?? result;
      } catch {}
    };
    child.stdout.setEncoding("utf8").on("data", (part) => {
      stdout += part;
      const lines = stdout.split("\n");
      stdout = lines.pop() ?? "";
      for (const line of lines) consume(line);
      if (stdout.length > WORKER_LIMITS.modelRequestBytes) cancel();
    });
    const [exit] = await once(child, "close");
    consume(stdout);
    return exit === 0 ? result : null;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

async function execute<Auth>(
  cli: Cli<Auth>,
  auth: Auth,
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
  const rootRule = mainBotRule(request, cli.declaration);
  const profiles = startable(request, cli.declaration);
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
        await log.abandon(cli.helperStopped);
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
    const tools = agentTools(request.tools, cli.declaration, rule)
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
    const cwd = await mkdtemp(path.join(tmpdir(), `tangow-${cli.declaration.name}-`));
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
      if (!address || typeof address === "string") throw new Error(cli.failed);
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
      const result = await runCli(cli, auth, {
        cwd,
        mcpUrl: `http://127.0.0.1:${address.port}${endpoint}`,
        instructions,
        prompt: clean(prompt),
        images: helper ? [] : (request.currentTurnImages ?? []),
        model: request.model,
        maxTurns: helper
          ? WORKER_LIMITS.modelRequestsPerHelper
          : WORKER_LIMITS.modelRequestsPerAttempt,
        signal,
      }).catch(() => null);
      if (paused) return { text: "", usage: { inputTokens: 0, outputTokens: 0 } };
      signal.throwIfAborted();
      if (!result) throw new Error(cli.failed);
      const { text, usage } = result;
      if (usage)
        await events.push({
          type: "usage",
          ...usage,
          provider: request.model.provider,
          model: request.model.id,
        });
      return {
        text: clean(stripModelControlTokens(text)),
        usage: { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 },
      };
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
