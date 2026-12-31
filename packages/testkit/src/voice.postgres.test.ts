import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  EncryptedSecretStore,
  SCRIPTED_MPEG,
  SCRIPTED_TRANSCRIPT,
  SCRIPTED_VOICE_ID,
} from "@tangow/adapters";
import { LIVE_VOICE_RELAY_MAX_BYTES, resolveEncryptionKey } from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { createLogger, createTestSink } from "@tangow/logging";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sessionCookieHeader } from "./index.js";

type App = { request: (input: string, init?: RequestInit) => Promise<Response> };

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeVoice = hasDb ? describe : describe.skip;

describeVoice("voice credentials and speech HTTP", () => {
  let app: App;
  let prisma: PrismaClient;
  let stop: () => Promise<void>;
  const stamp = Date.now();
  const logs = createTestSink();
  const dataDir = mkdtempSync(path.join(tmpdir(), "tangow-voice-"));

  beforeAll(async () => {
    const { createApp } = await import("../../../apps/api/src/app.ts");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      deploymentModelKey: "fake-deployment-key",
      logger: createLogger({ service: "api", sinks: [logs] }),
    });
    app = handles.app;
    prisma = handles.prisma;
    stop = handles.stop;
  });

  afterAll(async () => {
    await stop?.();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function liveVoicePerson(name: string) {
    const cookie = await signup(app, `live-${name}-${stamp}@tangow.test`, name);
    const me = await rpc<{ userId: string; spaceId: string }>(app, cookie, "me");
    const bot = await rpc<{ id: string }>(app, cookie, "bots/create", {
      name: "Juniper",
      title: "Private title",
      description: "Private description",
      instructions: "Private rules",
      notifyOnFinish: true,
    });
    const open = () => raw(app, cookie, "voice/live", { botId: bot.id, sdpOffer: "m=audio 9" });
    return { cookie, me, open };
  }

  async function signInToChatGpt(me: { userId: string; spaceId: string }, account: string) {
    const claims = { "https://api.openai.com/auth": { chatgpt_account_id: account } };
    const access = `fixture.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
    const expires = Date.now() + 3_600_000;
    const stored = await new EncryptedSecretStore(resolveEncryptionKey()).put(
      JSON.stringify({ type: "oauth", access, refresh: "fixture-refresh", expires }),
      { ...me, operationId: "test", traceId: "test", signal: new AbortController().signal },
    );
    await prisma.secret.create({
      data: { ...stored, userId: me.userId, spaceId: null, kind: "model" },
    });
    await prisma.userModelCredential.create({
      data: { userId: me.userId, provider: "openai-codex", label: "", secretId: stored.id },
    });
    return access;
  }

  it("opens live voice on the person's own ChatGPT sign-in and logs only a refusal's status", async () => {
    const owner = await liveVoicePerson("owner");
    const stranger = await liveVoicePerson("stranger");
    await prisma.user.update({ where: { id: owner.me.userId }, data: { locale: "fr" } });
    await signInToChatGpt(stranger.me, "stranger-account");
    const token = await signInToChatGpt(owner.me, "owner-account");
    const provider = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("Private refusal", { status: 429 }));
    logs.events.length = 0;

    const response = await owner.open();
    expect(await response.text()).toContain('"failure"');

    expect(provider).toHaveBeenCalledOnce();
    const { headers, body } = provider.mock.calls[0]![1]!;
    expect(headers).toMatchObject({ authorization: `Bearer ${token}` });
    expect(body).toContain("the live voice of Juniper,");
    expect(body).toContain("assume French");
    expect(body).not.toContain("Private");
    const written = JSON.stringify(logs.events);
    expect(written).toContain('"status":429');
    for (const secret of [token, "owner-account", "m=audio", "Private"])
      expect(written).not.toContain(secret);
    await expect(
      prisma.userModelCredential.findFirstOrThrow({ where: { userId: owner.me.userId } }),
    ).resolves.toMatchObject({ authFailedAt: null });
  });

  it("names no language to live voice when the person has none", async () => {
    const { me, open } = await liveVoicePerson("no-language");
    await signInToChatGpt(me, "no-language-account");
    const provider = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("", { status: 429 }));
    await (await open()).text();
    const body = String(provider.mock.calls[0]![1]!.body);
    expect(body).toContain("the live voice of Juniper,");
    expect(body).not.toMatch(/assume|English/);
  });

  it.each([
    ["the only live key of the person", false],
    ["the live key that the person chose over their ChatGPT sign-in", true],
  ])("opens live voice on %s", async (_, signedIn) => {
    const provider = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const { cookie, me, open } = await liveVoicePerson(`scripted-${signedIn}`);
    await rpc(app, cookie, "voice/connect", { provider: "scripted", apiKey: "fake-voice-key" });
    if (signedIn) {
      await signInToChatGpt(me, "chosen-account");
      await rpc(app, cookie, "voice/setLive", { provider: "scripted" });
    }
    const response = await open();
    const reader = response.body!.getReader();
    let received = "";
    while (!received.includes('"type"'))
      received += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(received).toContain("scripted-answer");
    expect(provider).not.toHaveBeenCalled();
  });

  it("stays on the ChatGPT sign-in when the person also saves a live key", async () => {
    const provider = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const { cookie, me, open } = await liveVoicePerson("both");
    await signInToChatGpt(me, "both-account");
    await rpc(app, cookie, "voice/connect", { provider: "scripted", apiKey: "fake-voice-key" });
    const received = await (await open()).text();
    expect(received).toContain('"failure"');
    expect(received).not.toContain("scripted-answer");
    expect(provider).toHaveBeenCalled();
  });

  it("never opens live voice on a deployment key", async () => {
    vi.stubEnv("PI_DEFAULT_PROVIDER", "openai-codex");
    const provider = vi.spyOn(globalThis, "fetch");
    const { cookie, open } = await liveVoicePerson("deployment");
    expect(await rpc(app, cookie, "voice/status")).toMatchObject({ live: false });
    expect((await open()).status).toBe(400);
    expect(provider).not.toHaveBeenCalled();
  });

  it.each(["voice/relay", "voice/relay/"])(
    "bounds a call to %s before the route reads it",
    async (path) => {
      const cookie = await signup(app, `relay-${path.length}-${stamp}@tangow.test`, "Relay");
      const send = (bytes: number) => {
        const empty = JSON.stringify({ json: { relayId: "old", messages: [""] } }).length;
        return raw(app, cookie, path, { relayId: "old", messages: ["a".repeat(bytes - empty)] });
      };
      const read = await send(LIVE_VOICE_RELAY_MAX_BYTES);
      expect(await read.json()).toMatchObject({ json: { code: "NOT_FOUND" } });
      expect((await send(LIVE_VOICE_RELAY_MAX_BYTES + 1)).status).toBe(413);
    },
  );

  it("connects a scripted key, speaks, and transcribes without leaking the secret", async () => {
    const cookie = await signup(app, `voice-${stamp}@tangow.test`, "Voice User");
    const other = await signup(app, `voice-other-${stamp}@tangow.test`, "Other Voice");

    const before = await rpc<{ ready: boolean; utterances: string[] }>(
      app,
      cookie,
      "voice/prepare",
      { text: "Hello there." },
    );
    expect(before).toEqual({ ready: false, utterances: [] });

    const catalog = await rpc<Array<{ id: string }>>(app, cookie, "voice/catalog");
    expect(catalog.map((entry) => entry.id)).toContain("scripted");

    const connected = await rpc<{ hasKey: boolean; provider: string; voiceId: string }>(
      app,
      cookie,
      "voice/connect",
      { provider: "scripted", apiKey: "fake-scripted-voice-key" },
    );
    expect(connected.hasKey).toBe(true);
    expect(connected.provider).toBe("scripted");
    expect(connected.voiceId).toBe(SCRIPTED_VOICE_ID);
    expect(JSON.stringify(connected)).not.toContain("fake-scripted-voice-key");

    const credentials = await rpc<Array<{ hasKey: boolean; voiceId: string }>>(
      app,
      cookie,
      "voice/credentials",
    );
    expect(credentials).toEqual([
      expect.objectContaining({ hasKey: true, voiceId: SCRIPTED_VOICE_ID }),
    ]);
    expect(JSON.stringify(credentials)).not.toContain("fake-scripted-voice-key");

    const prepared = await rpc<{ ready: boolean; utterances: string[] }>(
      app,
      cookie,
      "voice/prepare",
      { text: "Hello there. How are you?" },
    );
    expect(prepared.ready).toBe(true);
    expect(prepared.utterances.length).toBeGreaterThan(0);

    const spoken = await app.request("/api/voice/speak", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin: "http://127.0.0.1:5173",
      },
      body: JSON.stringify({ text: "Hello there." }),
    });
    expect(spoken.status).toBe(200);
    expect(spoken.headers.get("content-type")).toContain("audio/mpeg");
    expect(Buffer.from(await spoken.arrayBuffer())).toEqual(Buffer.from(SCRIPTED_MPEG));

    const transcribed = await app.request("/api/voice/transcribe", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin: "http://127.0.0.1:5173",
      },
      body: JSON.stringify({
        audioBase64: Buffer.from("noise").toString("base64"),
        mimeType: "audio/webm",
      }),
    });
    expect(transcribed.status).toBe(200);
    expect(await transcribed.json()).toEqual({ text: SCRIPTED_TRANSCRIPT });

    const bot = await rpc<{ id: string }>(app, cookie, "bots/create", {
      name: "Speaker",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: true,
    });
    const stolen = await raw(app, other, "voice/prepare", {
      text: "stolen",
      botId: bot.id,
    });
    expect(stolen.status).toBeGreaterThanOrEqual(400);

    const unauth = await app.request("/api/voice/speak", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({ text: "hello" }),
    });
    expect(unauth.status).toBe(401);
  });

  it("disconnects the actor credential and leaves another user's key in place", async () => {
    const cookie = await signup(app, `voice-disconnect-${stamp}@tangow.test`, "Voice Disconnect");
    const other = await signup(
      app,
      `voice-disconnect-other-${stamp}@tangow.test`,
      "Other Voice Disconnect",
    );
    const me = await rpc<{ userId: string }>(app, cookie, "me");

    await rpc(app, cookie, "voice/connect", {
      provider: "scripted",
      apiKey: "fake-scripted-voice-key",
    });
    const stored = await prisma.userVoiceCredential.findFirstOrThrow({
      where: { userId: me.userId, provider: "scripted" },
    });

    await expect(rpc(app, other, "voice/disconnect", { provider: "scripted" })).resolves.toEqual({
      ok: true,
    });
    await expect(
      prisma.userVoiceCredential.findUnique({ where: { id: stored.id } }),
    ).resolves.toMatchObject({ id: stored.id });
    await expect(
      prisma.secret.findUnique({ where: { id: stored.secretId } }),
    ).resolves.toMatchObject({ id: stored.secretId });

    await expect(rpc(app, cookie, "voice/disconnect", { provider: "scripted" })).resolves.toEqual({
      ok: true,
    });
    await expect(
      rpc<Array<{ provider: string }>>(app, cookie, "voice/credentials"),
    ).resolves.toEqual([]);
    await expect(
      prisma.userVoiceCredential.findUnique({ where: { id: stored.id } }),
    ).resolves.toBeNull();
    await expect(
      prisma.spaceVoicePreference.count({ where: { credentialId: stored.id } }),
    ).resolves.toBe(0);
    await expect(prisma.secret.findUnique({ where: { id: stored.secretId } })).resolves.toBeNull();

    const prepared = await rpc<{ ready: boolean }>(app, cookie, "voice/prepare", {
      text: "Hello there.",
    });
    expect(prepared.ready).toBe(false);

    await expect(rpc(app, cookie, "voice/disconnect", { provider: "scripted" })).resolves.toEqual({
      ok: true,
    });
  });
});

async function signup(app: App, email: string, name: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "test-password-123", name }),
  });
  expect(response.status).toBeLessThan(400);
  return sessionCookieHeader(response);
}

async function rpc<T>(app: App, cookie: string, proc: string, body: unknown = {}): Promise<T> {
  const res = await raw(app, cookie, proc, body);
  const text = await res.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (res.status >= 400 || parsed.error) {
    throw new Error(`${proc} ${res.status}: ${parsed.error?.message ?? text}`);
  }
  return parsed.json as T;
}

async function raw(app: App, cookie: string, proc: string, body: unknown) {
  return app.request(`/rpc/${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie,
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ json: body }),
  });
}
