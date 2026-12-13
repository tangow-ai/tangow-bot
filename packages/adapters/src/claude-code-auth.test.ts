import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { PrismaClient } from "@tangow/db";
import { expect, it, onTestFinished, vi } from "vitest";
import { ClaudeCodeLogins, claudeKey } from "./claude-code-auth.js";
import { EncryptedSecretStore } from "./secrets.js";

it.each([
  ["a member key", "sk-ant-test-personal", "sk-ant-test-personal"],
  [
    "a legacy Pi login",
    JSON.stringify({ type: "oauth", access: "access", refresh: "refresh", expires: 123 }),
    null,
  ],
  ["a missing secret", null, null],
])("resolves only the member's API key with %s", async (_, plaintext, expected) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "claude-key-"));
  onTestFinished(() => rm(dataDir, { recursive: true, force: true }));
  vi.stubEnv("PI_DEFAULT_PROVIDER", "anthropic");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const userId = "member";
  const secretStore = new EncryptedSecretStore("test-encryption-key");
  const secret = plaintext
    ? await secretStore.put(plaintext, {
        userId,
        spaceId: "space",
        operationId: "test",
        traceId: "test",
        signal: new AbortController().signal,
      })
    : null;
  const prisma = {
    userModelCredential: { findFirst: async () => ({ secretId: secret?.id ?? "missing" }) },
    secret: { findFirst: async () => secret },
  } as unknown as PrismaClient;
  const deps = { dataDir, prisma, secretStore, deploymentModelKey: "sk-ant-test-deployment" };
  expect(await claudeKey(deps, userId)).toBe(expected);
});

it("never bills the key while a subscription profile exists, even an expired one", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "claude-key-"));
  onTestFinished(() => rm(dataDir, { recursive: true, force: true }));
  const userId = "member";
  await mkdir(
    path.join(dataDir, "claude-code", createHash("sha256").update(userId).digest("hex")),
    {
      recursive: true,
    },
  );
  const secretStore = new EncryptedSecretStore("test-encryption-key");
  const lookup = vi.fn();
  const prisma = {
    userModelCredential: { findFirst: lookup },
    secret: { findFirst: lookup },
  } as unknown as PrismaClient;
  expect(await claudeKey({ dataDir, prisma, secretStore }, userId)).toBeNull();
  expect(lookup).not.toHaveBeenCalled();
});

vi.mock(import("node:child_process"), async (importOriginal) => ({
  ...(await importOriginal()),
  spawn: vi.fn(),
}));

it("reports an expired Claude session only between a completed sign-in and logout", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "claude-login-"));
  onTestFinished(() => rm(dataDir, { recursive: true, force: true }));
  let loggedIn = false;
  vi.mocked(spawn).mockImplementation((_command, args) => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      exitCode: null as number | null,
    });
    const action = Array.isArray(args) ? args[1] : undefined;
    if (action === "login") stdout.write("https://claude.ai/oauth/authorize?code=true\n");
    stdin.once("finish", () => {
      if (action === "login") loggedIn = true;
      if (action === "status") stdout.end(JSON.stringify({ loggedIn, authMethod: "claude.ai" }));
      child.exitCode = action === "status" && !loggedIn ? 1 : 0;
      child.emit("close", child.exitCode);
    });
    return child as unknown as ReturnType<typeof spawn>;
  });
  const logins = new ClaudeCodeLogins(dataDir);
  const status = () => logins.auth("member", { action: "status" });
  expect(await status()).toEqual({ status: "disconnected" });
  const login = await logins.auth("member", { action: "begin" });
  if (login.status !== "pending") throw new Error("Expected a pending sign-in");
  expect(await status()).toEqual({ status: "disconnected" });
  await expect(
    logins.auth("member", { action: "submit", loginId: login.loginId, code: "test#code" }),
  ).resolves.toEqual({ status: "connected" });
  loggedIn = false;
  expect(await status()).toEqual({ status: "disconnected", expired: true });
  await logins.auth("member", { action: "logout" });
  expect(await status()).toEqual({ status: "disconnected" });
});
