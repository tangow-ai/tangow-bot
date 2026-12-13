import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PrismaClient } from "@tangow/db";
import { expect, it, onTestFinished, vi } from "vitest";
import { claudeKey } from "./claude-code-auth.js";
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
