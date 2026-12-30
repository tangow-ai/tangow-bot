import type { BrowserSignInRequest, PageBrowserResult, SecretStore } from "@tangow/adapter-kit";
import type { BotSecretDestination } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { describe, expect, it, vi } from "vitest";
import { requestWithBotSecret, signInWithBotSecret } from "./bot-secrets.js";
import { EncryptedSecretStore } from "./secrets.js";

const run = { userId: "user-1", spaceId: "space-1" };
const destination: BotSecretDestination = {
  name: "example_api",
  origin: "https://api.example.test",
  auth: { type: "bearer" },
};
const secretStore = new EncryptedSecretStore("test-only-encryption-key");
const secret = "fake-key-with+/special=characters";
const publicResolver = async () => [{ address: "8.8.8.8", family: 4 as const }];

async function fixture(auth: BotSecretDestination["auth"] = destination.auth) {
  const id = "secret-1";
  const ciphertext = await secretStore.seal(secret, id);
  // Which rows a run may use is usableSecretsWhere's job, covered against Postgres in testkit.
  const row = {
    ...run,
    ...destination,
    otherOrigins: [] as string[],
    auth,
    id,
    ciphertext,
    createdAt: new Date(),
  };
  const prisma = {
    bot: { findFirst: async () => ({ userId: run.userId, visibility: "private", shares: [] }) },
    spaceMember: { count: async () => 1 },
    botSecret: { findMany: async () => [row] },
  } as unknown as PrismaClient;
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ok: true }));
  const registerRedactions = vi.fn();
  const input = {
    prisma,
    secretStore,
    run,
    botId: "bot-1",
    request: { name: destination.name, url: `${destination.origin}/v1/items` },
    signal: new AbortController().signal,
    remote: { fetch, resolveHostname: publicResolver },
    registerRedactions,
    canUseSiteLogin: async () => true,
  };
  return { input, fetch, row, registerRedactions };
}

describe("authenticated secret requests", () => {
  it.each([
    [{ type: "bearer" }, "Authorization", `Bearer ${secret}`],
    [{ type: "header", name: "X-Api-Key" }, "X-Api-Key", secret],
    [
      { type: "basic", username: "api-user" },
      "Authorization",
      `Basic ${Buffer.from(`api-user:${secret}`).toString("base64")}`,
    ],
  ] as const)(
    "injects %j only in backend headers and redacts response echoes",
    async (auth, header, value) => {
      const { input, fetch, registerRedactions } = await fixture(auth);
      fetch.mockImplementation(async (_url, init) => {
        expect(new Headers(init?.headers).get(header)).toBe(value);
        expect(init?.redirect).toBe("manual");
        return Response.json({
          [secret]: [
            secret,
            value,
            encodeURIComponent(secret),
            Buffer.from(secret).toString("base64"),
          ],
          items: [1, 2],
        });
      });
      const result = await requestWithBotSecret(input);
      expect(result).toMatchObject({ status: 200, body: { items: [1, 2] }, truncated: false });
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(JSON.stringify(result)).not.toContain(value);
      expect(JSON.stringify(result)).not.toContain(encodeURIComponent(secret));
      expect(registerRedactions).toHaveBeenCalledWith(expect.arrayContaining([secret, value]));
    },
  );

  it.each([
    "https://other.example.test/v1",
    "http://api.example.test/v1",
    "https://api.example.test:8443/v1",
    "https://api.example.test.evil.test/v1",
    "https://user:password@api.example.test/v1",
    "https://api.example.test/v1#fragment",
  ])("rejects destination %s", async (url) => {
    const { input, fetch } = await fixture();
    expect(
      await requestWithBotSecret({ ...input, request: { ...input.request, url } }),
    ).toMatchObject({ error: expect.any(String) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports an unreadable credential and unavailable storage distinctly without sending", async () => {
    const { input, fetch, row, registerRedactions } = await fixture();
    row.ciphertext = "unknown-format";
    expect(await requestWithBotSecret(input)).toEqual({
      error: "Credential could not be opened. Use request_secret to save it again.",
    });

    const unavailable: SecretStore = {
      seal: secretStore.seal.bind(secretStore),
      open: async () => ({ ok: false, reason: "unavailable" }),
    };
    expect(await requestWithBotSecret({ ...input, secretStore: unavailable })).toEqual({
      error: "Credential storage is temporarily unavailable. Try again later.",
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(registerRedactions).not.toHaveBeenCalled();
  });

  it("rejects private DNS answers without issuing a request", async () => {
    const { input, fetch } = await fixture();
    input.remote.resolveHostname = async () => [{ address: "169.254.169.254", family: 4 }];
    expect(await requestWithBotSecret(input)).toMatchObject({ error: expect.any(String) });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never follows redirects, including same-origin redirects", async () => {
    const { input, fetch } = await fixture();
    fetch.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: `${destination.origin}/redirected` },
      }),
    );
    expect(await requestWithBotSecret(input)).toMatchObject({ error: expect.any(String) });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not expose exception text or response headers", async () => {
    const { input, fetch } = await fixture();
    fetch.mockRejectedValueOnce(new Error(secret));
    expect(JSON.stringify(await requestWithBotSecret(input))).not.toContain(secret);
    fetch.mockResolvedValueOnce(new Response("ok", { headers: { "X-Echo": secret } }));
    expect(await requestWithBotSecret(input)).toEqual({
      status: 200,
      body: "ok",
      truncated: false,
    });
  });

  it("redacts before truncating and bounds the response body", async () => {
    const { input, fetch } = await fixture();
    fetch.mockResolvedValueOnce(new Response("x".repeat(19_990) + secret));
    const result = await requestWithBotSecret(input);
    expect(result).toMatchObject({ truncated: true });
    expect(JSON.stringify(result)).not.toContain("fake-key");
    fetch.mockResolvedValueOnce(new Response("x".repeat(1_000_001)));
    expect(await requestWithBotSecret(input)).toMatchObject({ error: expect.any(String) });
  });

  it("cancels a stalled response body", async () => {
    const { input, fetch } = await fixture();
    const controller = new AbortController();
    const cancel = vi.fn();
    fetch.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
    const pending = requestWithBotSecret({ ...input, signal: controller.signal });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    controller.abort();
    expect(await pending).toMatchObject({ error: expect.any(String) });
    expect(cancel).toHaveBeenCalled();
  });
});

describe("saved website login", () => {
  const login = { type: "login", username: "test@example.test" } as const;

  const otherSite = "https://login.example.test";
  const args = { name: destination.name, passwordRef: "password", usernameRef: "username" };

  it("checks only saved sites and never opens a login on a page outside the list", async () => {
    const { input, row } = await fixture(login);
    row.otherOrigins = [otherSite];
    const open = vi.fn(secretStore.open.bind(secretStore));
    const pageOrigin = "https://outside.example.test";
    const signIn = vi.fn(async (request: BrowserSignInRequest) => ({
      ok: request.origin === pageOrigin,
      url: pageOrigin,
    }));
    expect(
      await signInWithBotSecret({
        ...input,
        secretStore: { open, seal: secretStore.seal.bind(secretStore) },
        args,
        signIn,
      }),
    ).toMatchObject({ fallback: "request_takeover" });
    expect(signIn.mock.calls.map(([request]) => request.origin)).toEqual([
      destination.origin,
      otherSite,
    ]);
    for (const [request] of signIn.mock.calls) expect(request).not.toHaveProperty("password");
    expect(open).not.toHaveBeenCalled();
  });

  it("opens only after checking the matching secondary site and omits the username field when absent", async () => {
    const { input, row } = await fixture({ type: "login" });
    row.otherOrigins = [otherSite];
    const open = vi.fn(secretStore.open.bind(secretStore));
    const signIn = vi.fn(async (request: BrowserSignInRequest): Promise<PageBrowserResult> => {
      if (request.origin !== otherSite) return { ok: false };
      if (request.password === undefined) {
        expect(open).not.toHaveBeenCalled();
        return { ok: true };
      }
      return { ok: true, filled: true };
    });
    expect(
      await signInWithBotSecret({
        ...input,
        secretStore: { open, seal: secretStore.seal.bind(secretStore) },
        args,
        signIn,
      }),
    ).toEqual({ filled: true });
    expect(signIn.mock.calls.flat()).toEqual([
      { origin: destination.origin, passwordRef: "password" },
      { origin: otherSite, passwordRef: "password" },
      { origin: otherSite, passwordRef: "password", password: secret },
    ]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("reports an interrupted fill and never retries on another site", async () => {
    const { input, row } = await fixture(login);
    row.otherOrigins = [otherSite];
    const signIn = vi
      .fn<(request: BrowserSignInRequest) => Promise<PageBrowserResult>>()
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error(secret));
    expect(await signInWithBotSecret({ ...input, args, signIn })).toMatchObject({
      uncertain: true,
    });
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it("restricts login and API credential use to their own tools", async () => {
    const { input: api } = await fixture();
    const { input, fetch } = await fixture(login);
    const signIn = vi.fn();
    expect(
      await signInWithBotSecret({
        ...api,
        args: { name: destination.name, passwordRef: "password" },
        signIn,
      }),
    ).toMatchObject({ error: expect.stringContaining("secret_request") });
    expect(await requestWithBotSecret(input)).toMatchObject({
      error: expect.stringContaining("sign_in"),
    });
    expect(signIn).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
