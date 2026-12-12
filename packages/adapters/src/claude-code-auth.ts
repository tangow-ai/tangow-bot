import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { HarnessAuthAction, HarnessAuthState } from "@tangow/contracts";

export const CLAUDE_CODE_MODEL = { provider: "anthropic", id: "sonnet" } as const;
export const SIGN_IN_REQUIRED = "Sign in to Claude Code in space settings.";
const failed = "Could not sign in to Claude Code. Try again.";
const LOGIN_MS = 5 * 60_000;

function profile(dataDir: string, userId: string) {
  if (!userId) throw new Error(SIGN_IN_REQUIRED);
  return path.resolve(dataDir, "claude-code", createHash("sha256").update(userId).digest("hex"));
}

/** Only Claude Code owns its login, including storage, refresh and logout. */
export function startClaude(home: string, args: string[], cwd = home) {
  const manifest = createRequire(import.meta.url).resolve("@anthropic-ai/claude-code/package.json");
  const binary = path.join(path.dirname(manifest), "bin", "claude.exe");
  const child = spawn(binary, args, {
    cwd,
    stdio: ["pipe", "pipe", "ignore"],
    env: {
      PATH: process.env.PATH,
      HOME: home,
      USERPROFILE: home,
      CLAUDE_CONFIG_DIR: home,
      BROWSER: "false",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      ENABLE_TOOL_SEARCH: "false",
    },
  });
  child.stdin.on("error", () => {});
  return child;
}

async function authCommand(home: string, action: "status" | "logout") {
  const child = startClaude(home, ["auth", action, ...(action === "status" ? ["--json"] : [])]);
  const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  child.stdin.end();
  try {
    const [exit] = await once(child, "close");
    if (action === "logout") return exit === 0;
    if (exit !== 0) return false;
    const status = JSON.parse(output);
    return status.loggedIn === true && status.authMethod === "claude.ai";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function claudeProfile(dataDir: string, userId: string) {
  const home = profile(dataDir, userId);
  if (!(await stat(home).catch(() => null)) || !(await authCommand(home, "status"))) return null;
  return home;
}

type Login = {
  id: string;
  verificationUri?: string;
  child: ReturnType<typeof startClaude>;
  result: Promise<boolean>;
  stop(): void;
};

export class ClaudeCodeLogins {
  private readonly attempts = new Map<string, Login>();
  constructor(private readonly dataDir: string) {}

  async auth(userId: string, input: HarnessAuthAction): Promise<HarnessAuthState> {
    const home = profile(this.dataDir, userId);
    const attempt = this.attempts.get(userId);
    if (input.action === "status") {
      if (
        input.loginId &&
        attempt?.id === input.loginId &&
        attempt.verificationUri &&
        attempt.child.exitCode === null
      )
        return { status: "pending", loginId: attempt.id, verificationUri: attempt.verificationUri };
      return { status: (await claudeProfile(this.dataDir, userId)) ? "connected" : "disconnected" };
    }
    if (input.action === "begin") return this.begin(userId, home);

    if (input.action === "logout") {
      attempt?.stop();
      if (!(await authCommand(home, "logout")))
        throw new Error("Could not sign out of Claude Code.");
      await rm(home, { recursive: true, force: true });
      return { status: "disconnected" };
    }
    if (input.action === "cancel") {
      if (attempt?.id === input.loginId) attempt.stop();
      return { status: "disconnected" };
    }
    if (!attempt || attempt.id !== input.loginId) throw new Error(failed);
    try {
      if (attempt.child.exitCode === null) attempt.child.stdin.end(`${input.code.trim()}\n`);
      if (!(await attempt.result) || !(await authCommand(home, "status"))) throw new Error(failed);
      return { status: "connected" };
    } finally {
      attempt.stop();
    }
  }

  private async begin(userId: string, home: string): Promise<HarnessAuthState> {
    await mkdir(home, { recursive: true, mode: 0o700 });
    this.attempts.get(userId)?.stop();
    const child = startClaude(home, ["auth", "login", "--claudeai"]);
    const id = randomUUID();
    const result = once(child, "close").then(
      ([code]) => code === 0,
      () => false,
    );
    const stop = () => {
      clearTimeout(expiry);
      if (this.attempts.get(userId)?.id === id) this.attempts.delete(userId);
      if (child.exitCode === null) child.kill("SIGKILL");
    };
    const expiry = setTimeout(stop, LOGIN_MS);
    expiry.unref();
    const login: Login = { id, child, result, stop };
    this.attempts.set(userId, login);
    return new Promise((resolve, reject) => {
      const fail = () => {
        stop();
        reject(new Error(failed));
      };
      const timer = setTimeout(fail, 15_000);
      let buffer = "";
      const read = (part: string) => {
        buffer += part;
        const url = buffer.match(/https:\/\/claude\.ai\/oauth\/authorize\?[^\s]+(?=\s)/)?.[0];
        if (!url) return;
        clearTimeout(timer);
        child.stdout.off("data", read);
        login.verificationUri = url;
        resolve({ status: "pending", loginId: id, verificationUri: url });
      };
      child.stdout.setEncoding("utf8").on("data", read);
      void result.then((ok) => {
        clearTimeout(timer);
        if (!ok) fail();
        else resolve({ status: "connected" });
      });
    });
  }

  async remove(userId: string) {
    this.attempts.get(userId)?.stop();
    const home = profile(this.dataDir, userId);
    if (await stat(home).catch(() => null)) await authCommand(home, "logout");
    await rm(home, { recursive: true, force: true });
  }

  abortAll() {
    for (const login of this.attempts.values()) login.stop();
  }
}
