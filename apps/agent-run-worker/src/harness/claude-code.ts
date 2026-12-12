import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { CLAUDE_CODE_HARNESS } from "@tangow/adapter-kit";
import { WORKER_LIMITS } from "@tangow/adapters/runtime-worker/wire";
import type { GuestHarness } from "../harness.js";
import { tangowMcpHandler } from "../tangow-mcp.js";
import { CLAUDE_TOOLS, claudeMessages } from "./claude-messages.js";

export const claudeCodeHarness: GuestHarness = {
  declaration: CLAUDE_CODE_HARNESS,
  async run({ run, cwd, skillsDir, agent = "root" }, host) {
    host.signal.throwIfAborted();
    const relay = claudeMessages(run, host, agent, cwd, skillsDir);
    const mcp = tangowMcpHandler(
      run.tools,
      { ...host, callTool: (_, name, args, id) => host.callTool(agent, name, args, id) },
      cwd,
      { nativeToolSearch: false },
    );
    const home = await mkdtemp(path.join(tmpdir(), "tangow-claude-"));
    const prefix = `/${randomUUID()}`;
    const stop = new AbortController();
    const signal = AbortSignal.any([host.signal, stop.signal]);
    let failure: unknown;
    let silent = false;
    const server = createServer(async (req, res) => {
      const url = req.url?.split("?")[0];
      if (req.method !== "POST" || (url !== `${prefix}/v1/messages` && url !== `${prefix}/mcp`)) {
        res.writeHead(404).end();
        return;
      }
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > WORKER_LIMITS.modelRequestBytes)
            throw new Error("Claude Code request exceeds the worker limit");
          chunks.push(chunk);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (url === `${prefix}/mcp`) {
          const reply = await mcp(body);
          res
            .writeHead(reply ? 200 : 202, { "content-type": "application/json" })
            .end(JSON.stringify(reply));
          if (host.paused()) stop.abort();
          return;
        }
        if (host.paused()) {
          stop.abort();
          return;
        }
        if ((await relay(body, res)) === "silent") {
          silent = true;
          stop.abort();
          res.end();
        }
      } catch (error) {
        failure = error;
        res.writeHead(400).end();
        stop.abort();
      }
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Could not start the Claude Code relay");
      const base = `http://127.0.0.1:${address.port}${prefix}`;
      const native = run.tools.flatMap((tool) =>
        tool.where === "guest" ? (CLAUDE_TOOLS.get(tool.name) ?? []) : [],
      );
      const config = { mcpServers: { tangow: { type: "http", url: `${base}/mcp` } } };
      const child = spawn(
        "claude",
        [
          "--bare",
          "--print",
          "--no-session-persistence",
          "--setting-sources",
          "",
          "--disable-slash-commands",
          "--strict-mcp-config",
          "--mcp-config",
          JSON.stringify(config),
          "--tools",
          native.join(","),
          "--allowedTools",
          [...native, "mcp__tangow"].join(","),
          "--permission-mode",
          "dontAsk",
          "--model",
          run.model.id,
          "--output-format",
          "json",
        ],
        {
          cwd,
          detached: true,
          stdio: ["pipe", "pipe", "ignore"],
          // Never inherit the worker capability or the machine's Claude configuration.
          env: {
            PATH: process.env.PATH,
            HOME: home,
            CLAUDE_CONFIG_DIR: home,
            ANTHROPIC_BASE_URL: base,
            ANTHROPIC_API_KEY: "worker-relay",
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
            ENABLE_TOOL_SEARCH: "false",
          },
        },
      );
      const cancel = () => {
        // The CLI can be launched through a package wrapper. Its children hold stdout open.
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            child.kill("SIGKILL");
          }
        }
      };
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      try {
        let stdout = "";
        child.stdout.setEncoding("utf8").on("data", (chunk) => {
          stdout += chunk;
        });
        child.stdin.on("error", () => {}).end(run.prompt);
        const [code] = await once(child, "close");
        host.signal.throwIfAborted();
        if (host.paused() || silent) return { type: "done" };
        if (failure) throw failure;
        if (code !== 0) throw new Error(`Claude Code exited with status ${code}`);
        const output = JSON.parse(stdout);
        if (output.is_error || output.type !== "result")
          throw new Error("Claude Code did not complete the run");
        return { type: "done", text: output.result };
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    } finally {
      server.close();
      server.closeAllConnections();
      await rm(home, { recursive: true, force: true });
    }
  },
};
