import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createRequire } from "node:module";
import path from "node:path";
import type { AgentInputImage, AgentRuntime } from "@tangow/adapter-kit";
import { CODEX_HARNESS } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { getLogger } from "@tangow/logging";
import { z } from "zod";
import type { CliUsage } from "./cli-runtime.js";
import { cliEffort, createCliRuntime } from "./cli-runtime.js";
import { codexChoices } from "./codex-choices.js";
import type { WorkerTrace } from "./runtime-worker/runtime.js";

const disabled = [
  "shell_tool",
  "shell_snapshot",
  "unified_exec",
  "view_image",
  "multi_agent",
  "sleep_tool",
  "apps",
  "plugins",
  "goals",
  "image_generation",
  "browser_use",
  "computer_use",
  "tool_suggest",
  "hooks",
  // On, a message sent mid-run cuts off the script being run, whose later calls may never happen.
  "instant_interrupt",
];

/** The search tool Codex runs itself, and the provider path it calls for it. */
const WEB_SEARCH = "web__run";
const SEARCH_PATH = "/alpha/search";

const threadSchema = z.object({ thread: z.object({ id: z.string() }) });
const turnSchema = z.object({ turn: z.object({ id: z.string() }) });

/** Codex numbers its own requests, so an id alone does not make a reply. */
const requestSchema = z.object({ id: z.union([z.string(), z.number()]), method: z.string() });
/** A refused request has an `error` and no `result`. */
const replySchema = z.object({
  id: z.number(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
});

const notificationSchema = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("item/completed"),
    params: z.object({
      item: z.discriminatedUnion("type", [
        z.object({ type: z.literal("agentMessage"), text: z.string() }),
        z.object({
          type: z.literal("webSearch"),
          id: z.string(),
          /** A search, or a page it opened: `type` and what it asked for. */
          action: z.record(z.string(), z.unknown()).nullable(),
          /** Null when the search failed or the provider answered with text only. */
          results: z.unknown().optional(),
        }),
      ]),
    }),
  }),
  z.object({
    method: z.literal("thread/tokenUsage/updated"),
    params: z.object({
      tokenUsage: z.object({
        total: z.object({
          inputTokens: z.number(),
          cachedInputTokens: z.number(),
          cacheWriteInputTokens: z.number(),
          outputTokens: z.number(),
        }),
      }),
    }),
  }),
  z.object({
    method: z.literal("turn/completed"),
    params: z.object({ turn: z.object({ status: z.string() }) }),
  }),
]);

/** Spawn the native process so cancellation kills the model loop itself. */
export function codexBinary() {
  const { platform, arch } = process;
  const os = { linux: "unknown-linux-musl", darwin: "apple-darwin" };
  if ((platform !== "linux" && platform !== "darwin") || (arch !== "x64" && arch !== "arm64"))
    return null;
  const triple = `${arch === "x64" ? "x86_64" : "aarch64"}-${os[platform]}`;
  try {
    const manifest = createRequire(import.meta.url).resolve("@openai/codex/package.json");
    const native = createRequire(manifest).resolve(
      `@openai/codex-${platform}-${arch}/package.json`,
    );
    return path.join(path.dirname(native), "vendor", triple, "bin", "codex");
  } catch {
    return null;
  }
}

function accountId(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    const id = payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
    return typeof id === "string" && id.trim() ? id : null;
  } catch {
    return null;
  }
}

export function createCodexRuntime(trace?: WorkerTrace): AgentRuntime {
  return codexRuntimeAt("https://chatgpt.com/backend-api/codex", trace);
}

export function codexRuntimeAt(baseUrl: string, trace?: WorkerTrace): AgentRuntime {
  const upstreamUrl = (path: string) => new URL(`${baseUrl}${path}`);
  const endpoint = upstreamUrl("/responses");
  const request = endpoint.protocol === "https:" ? httpsRequest : httpRequest;
  return createCliRuntime({
    declaration: CODEX_HARNESS,
    webSearch: WEB_SEARCH,
    trace,
    failed: "Codex could not complete the run. Try again.",
    helperStopped: "Codex helper stopped.",
    async authorize({ model }) {
      const account = model.apiKey && accountId(model.apiKey);
      if (model.provider !== CODEX_CONNECTION_PROVIDER || !model.apiKey || !account)
        throw new Error(CODEX_SIGN_IN_REQUIRED);
      return { token: model.apiKey, account };
    },
    async start(
      { token, account },
      { cwd, mcpUrl, instructions, prompt, images, model, signal, maxTurns, webSearch },
      trace,
    ) {
      const binary = codexBinary();
      if (!binary) throw new Error("Missing Codex binary");
      const effort = cliEffort(model, codexChoices.models.thinkingLevels);
      const args = [
        "app-server",
        "-c",
        `model=${JSON.stringify(model.id)}`,
        ...(effort ? ["-c", `model_reasoning_effort=${effort}`] : []),
        "-c",
        'model_provider="chatgpt"',
        "-c",
        `mcp_servers.tangow={url=${JSON.stringify(mcpUrl)},required=true,default_tools_approval_mode="approve"}`,
        "-c",
        `model_instructions_file=${JSON.stringify(instructions)}`,
        "-c",
        `web_search="${webSearch ? "live" : "disabled"}"`,
        "-c",
        "skills.include_instructions=false",
        "-c",
        "skills.bundled.enabled=false",
        "-c",
        "agents.enabled=false",
        "-c",
        "include_permissions_instructions=false",
        "-c",
        "include_environment_context=false",
        // GPT-6 reaches Tangow MCP through the code-mode isolate.
        ...disabled.flatMap((feature) => ["--disable", feature]),
      ];
      // Codex repeats each input on one line of its output, where a photo sent inline could pass the
      // limit on what a line may hold.
      const input = async (text: string, images: AgentInputImage[] = []) => [
        { type: "text", text, text_elements: [] },
        ...(await Promise.all(
          images.map(async ({ mimeType, data }) => {
            const file = path.join(cwd, `${randomUUID()}.${mimeType.slice("image/".length)}`);
            await writeFile(file, data, { mode: 0o600 });
            return { type: "localImage", path: file };
          }),
        )),
      ];
      const firstInput = await input(prompt, images);
      signal.throwIfAborted();
      const server = createServer();
      const close = () => {
        server.close();
        server.closeAllConnections();
      };
      server.listen(0, "127.0.0.1");
      try {
        await once(server, "listening");
        signal.throwIfAborted();
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Missing Codex endpoint");
        const localUrl = `http://127.0.0.1:${address.port}`;
        args.push(
          "-c",
          `model_providers.chatgpt={name="ChatGPT",base_url=${JSON.stringify(localUrl)},env_key="TANGOW_CODEX_TOKEN",wire_api="responses",env_http_headers={"chatgpt-account-id"="TANGOW_CODEX_ACCOUNT"},supports_standalone_web_search=${webSearch}}`,
        );
        const child = spawn(binary, args, {
          cwd,
          stdio: ["pipe", "pipe", "ignore"],
          // Codex's own credential variables can silently change billing.
          env: {
            PATH: process.env.PATH,
            HOME: cwd,
            CODEX_HOME: cwd,
            TANGOW_CODEX_TOKEN: token,
            TANGOW_CODEX_ACCOUNT: account,
          },
        });
        // Codex does not report code-mode calls. Count actual requests, searches and retries included.
        let remaining = maxTurns;
        server.on("request", (req, res) => {
          if (
            req.method !== "POST" ||
            !(req.url === "/responses" || (webSearch && req.url === SEARCH_PATH)) ||
            req.headers.authorization !== `Bearer ${token}`
          ) {
            res.writeHead(404).end();
            return;
          }
          if (--remaining < 0) {
            child.kill("SIGKILL");
            res.destroy();
            return;
          }
          const upstream = request(
            upstreamUrl(req.url),
            {
              method: "POST",
              headers: { ...req.headers, host: endpoint.host },
            },
            (reply) => {
              res.writeHead(reply.statusCode ?? 502, reply.headers);
              reply.on("error", () => res.destroy()).pipe(res);
            },
          );
          res.on("close", () => upstream.destroy());
          upstream.on("error", () => res.destroy());
          req.pipe(upstream);
        });
        child.once("close", close);
        child.stdin.on("error", () => {});

        const replies = new Map<number, (result: unknown) => void>();
        const write = (message: object, failed?: () => void) =>
          child.stdin.write(`${JSON.stringify(message)}\n`, (error) => error && failed?.());
        /** The result, or nothing when Codex refuses or is gone. */
        const ask = (method: string, params: object) =>
          new Promise<unknown>((resolve) => {
            const id = replies.size + 1;
            replies.set(id, resolve);
            write({ id, method, params }, () => resolve(undefined));
          });
        child.once("close", () => {
          for (const resolve of replies.values()) resolve(undefined);
        });
        const started = (async () => {
          const clientInfo = { name: "tangow", title: null, version: "1" };
          if (!(await ask("initialize", { clientInfo, capabilities: null }))) return;
          write({ method: "initialized" });
          const thread = threadSchema.safeParse(
            await ask("thread/start", {
              cwd,
              ephemeral: true,
              sandbox: "read-only",
              approvalPolicy: "never",
            }),
          );
          if (!thread.success) return;
          const threadId = thread.data.thread.id;
          const turn = turnSchema.safeParse(
            await ask("turn/start", { threadId, input: firstInput }),
          );
          return turn.data && { threadId, expectedTurnId: turn.data.turn.id };
        })();
        // Closing its input is what ends Codex.
        void started.then((turn) => turn || child.stdin.end());

        let text = "";
        let usage: CliUsage | undefined;
        const read = (message: unknown) => {
          const asked = requestSchema.safeParse(message);
          if (asked.success) {
            const error = { code: -32601, message: "Not supported." };
            write({ id: asked.data.id, error });
            return null;
          }
          const reply = replySchema.safeParse(message);
          if (reply.success) {
            const { id, result, error } = reply.data;
            if (error) getLogger().error("codex request refused", new Error(error.message));
            replies.get(id)?.(result);
            return null;
          }
          const { data } = notificationSchema.safeParse(message);
          if (data?.method === "item/completed") {
            const { item } = data.params;
            if (item.type === "agentMessage") text = item.text;
            else {
              // Codex names what it searched for only once it is done.
              const { type: _, ...asked } = item.action ?? {};
              const args = Object.entries(asked).filter(([, value]) => value !== null);
              trace.searchStarted(item.id, Object.fromEntries(args));
              const output = item.results
                ? JSON.stringify(item.results)
                : "Codex reported no results for this search.";
              trace.resultRead(item.id, output, false);
            }
          }
          if (data?.method === "thread/tokenUsage/updated") {
            const { total } = data.params.tokenUsage;
            usage = {
              inputTokens: total.inputTokens,
              outputTokens: total.outputTokens,
              cacheReadTokens: total.cachedInputTokens,
              cacheWriteTokens: total.cacheWriteInputTokens,
            };
          }
          if (data?.method !== "turn/completed") return null;
          child.stdin.end();
          // Codex exits normally after a failed turn too.
          return data.params.turn.status === "completed" ? { text, usage } : null;
        };
        return {
          child,
          read,
          async send(text, images) {
            const turn = await started;
            if (turn) await ask("turn/steer", { ...turn, input: await input(text, images) });
          },
        };
      } catch (error) {
        close();
        throw error;
      }
    },
  });
}
