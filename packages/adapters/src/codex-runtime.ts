import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { AgentRuntime } from "@tangow/adapter-kit";
import { CODEX_HARNESS } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { z } from "zod";
import { createCliRuntime } from "./cli-runtime.js";

const disabled = [
  "shell_tool",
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
];

const eventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("item.completed"),
    item: z.object({ type: z.literal("agent_message"), text: z.string() }),
  }),
  z.object({
    type: z.literal("turn.completed"),
    usage: z
      .object({
        input_tokens: z.number(),
        cached_input_tokens: z.number().optional(),
        output_tokens: z.number(),
      })
      .optional(),
  }),
  z.object({ type: z.enum(["turn.failed", "error"]) }),
]);

/** Spawn the native process so cancellation kills the model loop itself. */
export function codexBinary() {
  const { platform, arch } = process;
  const os = { linux: "unknown-linux-musl", darwin: "apple-darwin", win32: "pc-windows-msvc" };
  if (
    (platform !== "linux" && platform !== "darwin" && platform !== "win32") ||
    (arch !== "x64" && arch !== "arm64")
  )
    return null;
  const triple = `${arch === "x64" ? "x86_64" : "aarch64"}-${os[platform]}`;
  const manifest = createRequire(import.meta.url).resolve("@openai/codex/package.json");
  try {
    const native = createRequire(manifest).resolve(
      `@openai/codex-${platform}-${arch}/package.json`,
    );
    return path.join(
      path.dirname(native),
      "vendor",
      triple,
      "bin",
      platform === "win32" ? "codex.exe" : "codex",
    );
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

export function createCodexRuntime(
  _dataDir: string,
  baseUrl = "https://chatgpt.com/backend-api/codex",
): AgentRuntime {
  return createCliRuntime({
    declaration: CODEX_HARNESS,
    failed: "Codex could not complete the run. Try again.",
    helperStopped: "Codex helper stopped.",
    async authorize({ model }) {
      const account = model.apiKey && accountId(model.apiKey);
      if (model.provider !== CODEX_CONNECTION_PROVIDER || !model.apiKey || !account)
        throw new Error(CODEX_SIGN_IN_REQUIRED);
      return { token: model.apiKey, account };
    },
    async start({ token, account }, { cwd, mcpUrl, instructions, prompt, images, model, signal }) {
      const binary = codexBinary();
      if (!binary) throw new Error("Missing Codex binary");
      const args = [
        "exec",
        "--json",
        "--ephemeral",
        "--ignore-user-config",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "-m",
        model.id,
        "-c",
        'approval_policy="never"',
        "-c",
        'model_provider="chatgpt"',
        "-c",
        `model_providers.chatgpt={name="ChatGPT",base_url=${JSON.stringify(baseUrl)},env_key="TANGOW_CODEX_TOKEN",wire_api="responses",env_http_headers={"chatgpt-account-id"="TANGOW_CODEX_ACCOUNT"}}`,
        "-c",
        `mcp_servers.tangow={url=${JSON.stringify(mcpUrl)},required=true,default_tools_approval_mode="approve"}`,
        "-c",
        `model_instructions_file=${JSON.stringify(instructions)}`,
        "-c",
        'web_search="disabled"',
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
      for (const [index, image] of images.entries()) {
        const file = path.join(cwd, `image-${index}.${image.mimeType.slice("image/".length)}`);
        await writeFile(file, image.data, { mode: 0o600 });
        args.push("-i", file);
      }
      signal.throwIfAborted();
      const child = spawn(binary, [...args, "-"], {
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
      child.stdin.on("error", () => {});
      child.stdin.end(prompt);
      return child;
    },
    createReader() {
      let text = "";
      let failed = false;
      return (event) => {
        const { data } = eventSchema.safeParse(event);
        if (!data || failed) return null;
        switch (data.type) {
          case "item.completed":
            text = data.item.text;
            return null;
          case "error":
          case "turn.failed":
            failed = true;
            return null;
          case "turn.completed":
            return {
              text,
              usage: data.usage && {
                inputTokens: data.usage.input_tokens,
                outputTokens: data.usage.output_tokens,
                cacheReadTokens: data.usage.cached_input_tokens,
              },
            };
        }
      };
    },
  });
}
