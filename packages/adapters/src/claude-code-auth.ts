import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { HarnessAuthAction, HarnessAuthState } from "@tangow/contracts";
import { CLAUDE_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { findNewestUserModelCredential } from "@tangow/db";
import type { ModelAccess } from "./harness-registry.js";
import { parseModelSecret } from "./pi-oauth.js";

export const SIGN_IN_REQUIRED = CLAUDE_SIGN_IN_REQUIRED;
const failed = "Could not sign in to Claude Code. Try again.";
const LOGIN_MS = 5 * 60_000;

function profile(dataDir: string, userId: string) {
  if (!userId) throw new Error(SIGN_IN_REQUIRED);
  return path.resolve(dataDir, "claude-code", createHash("sha256").update(userId).digest("hex"));
}

/** Only Claude Code owns its login, including storage, refresh and logout. */
export function startClaude(home: string, args: string[], cwd = home, apiKey?: string) {
  const manifest = createRequire(import.meta.url).resolve("@anthropic-ai/claude-code/package.json");
  const binary = path.join(path.dirname(manifest), "bin", "claude.exe");
  const child = spawn(binary, args, {
    cwd,
    stdio: ["pipe", "pipe", "ignore"],
    env: {
      ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}),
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
    const status = JSON.parse(output);
    if (status.loggedIn === false) return false;
    return exit === 0 && status.loggedIn === true && status.authMethod === "claude.ai"
      ? true
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** An expired subscription must never silently switch billing to a saved key. */
export async function claudeKey(deps: ModelAccess, userId: string) {
  const home = profile(deps.dataDir ?? "./data", userId);
  if (
    await stat(home).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    })
  )
    return null;
  const credential = await findNewestUserModelCredential(deps.prisma, userId, "anthropic");
  if (!credential) return null;
  const row = await deps.prisma.secret.findFirst({
    where: { id: credential.secretId, userId, spaceId: null, kind: "model" },
    select: { id: true, ciphertext: true },
  });
  if (!row) return null;
  const secret = parseModelSecret(deps.secretStore.load(row.ciphertext, row.id));
  return secret.kind === "api_key" ? secret.key : null;
}

async function profileStatus(home: string) {
  if (!(await stat(home).catch(() => null))) return null;
  return authCommand(home, "status");
}

export async function claudeProfile(dataDir: string, userId: string) {
  const home = profile(dataDir, userId);
  return (await profileStatus(home)) ? home : null;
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
  /** Members whose profile folder exists only because a first login is under way. */
  private readonly unfinished = new Set<string>();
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
      const loggedIn = await profileStatus(home);
      if (loggedIn) return { status: "connected" };
      if (loggedIn === false && !this.unfinished.has(userId) && attempt?.child.exitCode !== null)
        return { status: "disconnected", expired: true };
      return { status: "disconnected" };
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
    if (!(await stat(home).catch(() => null))) this.unfinished.add(userId);
    await mkdir(home, { recursive: true, mode: 0o700 });
    this.attempts.get(userId)?.stop();
    const child = startClaude(home, ["auth", "login", "--claudeai"]);
    const id = randomUUID();
    const result = once(child, "close").then(
      ([code]) => code === 0,
      () => false,
    );
    // An abandoned first login must not leave a folder that blocks an Anthropic key (see claudeKey).
    void result.then(async (ok) => {
      if (ok) this.unfinished.delete(userId);
      else if (this.unfinished.has(userId) && !this.attempts.has(userId)) {
        this.unfinished.delete(userId);
        await rm(home, { recursive: true, force: true });
      }
    });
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
