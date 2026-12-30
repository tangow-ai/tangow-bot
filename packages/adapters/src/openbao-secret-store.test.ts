import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenBaoSecretStore } from "./openbao-secret-store.js";
import { testSecretStore } from "./secret-store-conformance.test-support.js";
import { createVaultSecretStore, migrateLocalBotSecrets } from "./secret-store-factory.js";
import { EncryptedSecretStore } from "./secrets.js";

const baseUrl = "https://vault.example";
const roleId = "fixture-role";
const secretId = "fixture-secret";

function fixture() {
  let generation = 0;
  let tokenExpiresAt = 0;
  let decryptStatus = 200;
  let rejectedRequests = 0;
  const records = new Map<string, { plaintext: string; associatedData: string }>();
  const fakeFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const body: Record<string, string> = await request.json();
    const path = new URL(request.url).pathname;
    switch (path) {
      case "/v1/auth/approle/login":
        if (body.role_id !== roleId || body.secret_id !== secretId) {
          return new Response(null, { status: 400 });
        }
        tokenExpiresAt = Date.now() + 300_000;
        generation++;
        return Response.json({
          auth: { client_token: `token-${generation}`, lease_duration: 300 },
        });
      case "/v1/transit/encrypt/vault":
      case "/v1/transit/decrypt/vault": {
        if (
          request.headers.get("X-Vault-Token") !== `token-${generation}` ||
          Date.now() >= tokenExpiresAt
        ) {
          rejectedRequests++;
          return new Response(null, { status: 403 });
        }
        if (path === "/v1/transit/encrypt/vault") {
          if (body.plaintext === undefined || body.associated_data === undefined) {
            return new Response(null, { status: 400 });
          }
          const ciphertext = `vault:v1:fixture-${records.size}`;
          records.set(ciphertext, {
            plaintext: body.plaintext,
            associatedData: body.associated_data,
          });
          return Response.json({ data: { ciphertext } });
        }
        if (decryptStatus !== 200) return new Response(null, { status: decryptStatus });
        const record = records.get(body.ciphertext ?? "");
        if (!record || record.associatedData !== body.associated_data) {
          return new Response(null, { status: 400 });
        }
        return Response.json({ data: { plaintext: record.plaintext } });
      }
      default:
        return new Response(null, { status: 404 });
    }
  };

  return {
    fetch: fakeFetch,
    rejectedRequests: () => rejectedRequests,
    store: new OpenBaoSecretStore({ baseUrl, roleId, secretId, fetch: fakeFetch }),
    expireToken: () => {
      tokenExpiresAt = 0;
    },
    failDecrypt: (status: number) => {
      decryptStatus = status;
    },
  };
}

testSecretStore(() => fixture().store);

describe("OpenBao transport", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(["expiry", "rejection"])("logs in again after token %s", async (failure) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, expireToken, rejectedRequests } = fixture();
    const sealed = await store.seal("secret", "record");
    if (failure === "expiry") vi.setSystemTime(Date.now() + 300_000);
    else expireToken();

    await expect(store.open(sealed, "record")).resolves.toEqual({ ok: true, plaintext: "secret" });
    expect(rejectedRequests()).toBe(failure === "expiry" ? 0 : 1);
  });

  it("reports a server error as unavailable", async () => {
    const { store, failDecrypt } = fixture();
    const sealed = await store.seal("secret", "record");
    failDecrypt(503);
    await expect(store.open(sealed, "record")).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });
  });

  it("reports a timed-out request as unavailable", async () => {
    const store = new OpenBaoSecretStore({
      baseUrl,
      roleId,
      secretId,
      timeoutMs: 1,
      fetch: async (_input, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    });
    await expect(store.open("vault:v1:fixture", "record")).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });
  });

  it("selects the local store by default and uses the configured engine when selected", async () => {
    const local = createVaultSecretStore("fixture-key", {});
    const sealed = await local.seal("secret", "record");
    await expect(new EncryptedSecretStore("fixture-key").open(sealed, "record")).resolves.toEqual({
      ok: true,
      plaintext: "secret",
    });

    vi.stubGlobal("fetch", fixture().fetch);
    const remote = createVaultSecretStore("fixture-key", {
      VAULT_ENGINE: "openbao",
      VAULT_ENGINE_URL: baseUrl,
      VAULT_ENGINE_CREDENTIAL: JSON.stringify({ roleId, secretId }),
    });
    await expect(remote.seal("secret", "record")).resolves.toMatch(/^vault:v1:/);
  });

  it("keeps local keys readable through an outage and converts them without overwriting a newer save", async () => {
    const { prisma, close } = await openPgliteDatabase();
    try {
      const owner = { userId: "owner", spaceId: "space" };
      await prisma.user.create({
        data: { id: owner.userId, name: "Owner", email: "owner@example.test" },
      });
      await prisma.organization.create({
        data: { id: "org", name: "Organization", slug: "org", createdAt: new Date() },
      });
      await prisma.space.create({
        data: { id: owner.spaceId, organizationId: "org", name: "Space" },
      });
      const key = "fixture-key";
      const local = new EncryptedSecretStore(key);
      const context = {
        ...owner,
        operationId: "save-key",
        traceId: "save-key",
        signal: new AbortController().signal,
      };
      const original = await local.put("saved-key", context, "original");
      const edited = await local.put("old-key", context, "edited");
      await prisma.botSecret.createMany({
        data: [original, edited].map((row) => ({
          ...owner,
          ...row,
          name: row.id,
          origin: "https://service.example.test",
          auth: { type: "bearer" },
        })),
      });

      const engine = fixture();
      const newerCiphertext = await engine.store.seal("new-key", edited.id);
      let available = false;
      let outageRequests = 0;
      const fetchEngine: typeof fetch = async (input, init) => {
        if (!available) {
          outageRequests += 1;
          throw new Error("OpenBao offline");
        }
        const request = new Request(input, init);
        if (new URL(request.url).pathname === "/v1/transit/encrypt/vault") {
          const body: Record<string, string> = await request.json();
          if (body.associated_data === Buffer.from(edited.id).toString("base64")) {
            await prisma.botSecret.update({
              where: { id: edited.id },
              data: { ciphertext: newerCiphertext },
            });
          }
        }
        return engine.fetch(input, init);
      };
      vi.stubGlobal("fetch", fetchEngine);
      const remote = createVaultSecretStore(key, {
        VAULT_ENGINE: "openbao",
        VAULT_ENGINE_URL: baseUrl,
        VAULT_ENGINE_CREDENTIAL: JSON.stringify({ roleId, secretId }),
      });
      const ciphertext = async (id: string) =>
        (await prisma.botSecret.findUniqueOrThrow({ where: { id } })).ciphertext;

      await migrateLocalBotSecrets(prisma, remote);
      expect(await ciphertext(original.id)).toBe(original.ciphertext);
      expect(await ciphertext(edited.id)).toBe(edited.ciphertext);
      expect(await remote.open(await ciphertext(original.id), original.id)).toEqual({
        ok: true,
        plaintext: "saved-key",
      });
      expect(outageRequests).toBe(1);
      await expect(remote.seal("new-save", original.id)).rejects.toThrow("could not seal");

      available = true;
      expect(await remote.open(await ciphertext(original.id), original.id)).toEqual({
        ok: true,
        plaintext: "saved-key",
      });
      await migrateLocalBotSecrets(prisma, remote);
      const converted = await ciphertext(original.id);
      expect(converted).toMatch(/^vault:v1:/);
      expect(await remote.open(converted, original.id)).toEqual({
        ok: true,
        plaintext: "saved-key",
      });
      expect(await ciphertext(edited.id)).toBe(newerCiphertext);
      expect(await remote.open(await ciphertext(edited.id), edited.id)).toEqual({
        ok: true,
        plaintext: "new-key",
      });
    } finally {
      await close();
    }
  });

  it("authenticates with mounted AppRole files", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tangow-vault-"));
    try {
      writeFileSync(join(directory, "role-id"), roleId);
      writeFileSync(join(directory, "secret-id"), secretId);
      vi.stubGlobal("fetch", fixture().fetch);
      const remote = createVaultSecretStore("fixture-key", {
        VAULT_ENGINE: "openbao",
        VAULT_ENGINE_URL: baseUrl,
        VAULT_ENGINE_CREDENTIAL_DIR: directory,
      });
      await expect(remote.seal("secret", "record")).resolves.toMatch(/^vault:v1:/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  const credential = "fixture-not-json-credential";
  it.each([
    [{ VAULT_ENGINE: "unknown" }, "VAULT_ENGINE must be local or openbao"],
    [
      { VAULT_ENGINE: "openbao", VAULT_ENGINE_URL: "ftp://vault.example" },
      "VAULT_ENGINE=openbao requires a valid VAULT_ENGINE_URL",
    ],
    [
      { VAULT_ENGINE: "openbao", VAULT_ENGINE_URL: baseUrl, VAULT_ENGINE_CREDENTIAL: credential },
      "VAULT_ENGINE=openbao requires readable AppRole credentials via VAULT_ENGINE_CREDENTIAL_DIR or VAULT_ENGINE_CREDENTIAL",
    ],
  ])("rejects an invalid engine configuration without echoing the credential", (env, message) => {
    let thrown = "";
    try {
      createVaultSecretStore("fixture-key", env);
    } catch (error) {
      thrown = (error as Error).message;
    }
    expect(thrown).toBe(message);
    expect(thrown).not.toContain(credential);
  });
});
