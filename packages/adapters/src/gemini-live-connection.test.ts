import { once } from "node:events";
import type { IncomingHttpHeaders } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { inspect } from "node:util";
import type { LiveVoiceRequest } from "@tangow/adapter-kit";
import { LiveVoiceError } from "@tangow/adapter-kit";
import { createLogger, createTestSink, getLogger, installLogger } from "@tangow/logging";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { connect } from "./gemini-live-connection.js";

const request = {
  credential: { kind: "api-key" as const, token: "fixture-key" },
  sdpOffer: "fixture-offer",
  instructions: "Answer briefly",
  voiceId: "fixture-voice",
};
const secrets = ["fixture-key", "fixture-token", "fixture-session", "fixture-offer"];
type Credential = LiveVoiceRequest["credential"];
const steps = ["create", "token", "exchange", "delete"] as const;
type Step = (typeof steps)[number];
type Reply = { status?: number; body?: string; silent?: boolean };

async function fakeProvider(replies: Partial<Record<Step, Reply>> = {}) {
  const calls: { step: Step; url: string; headers: IncomingHttpHeaders; body: unknown }[] = [];
  const bodies: Record<Step, unknown> = {
    create: { id: "fixture-session" },
    token: { auth_token: "fixture-token" },
    exchange: { answer_sdp: "fixture-answer" },
    delete: {},
  };
  const http = createServer(async (req, res) => {
    const url = req.url!;
    const step =
      req.method === "DELETE"
        ? "delete"
        : url.includes(":webrtc")
          ? "exchange"
          : url.endsWith("/auth_tokens")
            ? "token"
            : "create";
    calls.push({
      step,
      url,
      headers: req.headers,
      body: req.method === "POST" && (await json(req)),
    });
    const { status = 200, body = JSON.stringify(bodies[step]), silent } = replies[step] ?? {};
    if (!silent) res.writeHead(status, { location: "/elsewhere" }).end(body);
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  onTestFinished(() => {
    http.close();
    http.closeAllConnections();
  });
  const service = `http://127.0.0.1:${(http.address() as AddressInfo).port}/interactions`;
  return {
    calls,
    steps: () => calls.map(({ step }) => step),
    open: (signal = new AbortController().signal, credential: Credential = request.credential) =>
      connect({ ...request, credential }, signal, service),
  };
}

function captureLogs() {
  const previous = getLogger();
  const sink = createTestSink();
  installLogger(createLogger({ service: "api", sinks: [sink] }));
  onTestFinished(() => installLogger(previous));
  return sink;
}

describe("opening", () => {
  it("negotiates with a short token and never with the key", async () => {
    const { open, calls, steps } = await fakeProvider();
    expect((await open()).sdpAnswer).toBe("fixture-answer");
    expect(steps()).toEqual(["create", "token", "exchange"]);
    const [create, token, exchange] = calls;
    expect(create!.body).toMatchObject({
      system_instruction: "Answer briefly",
      store: false,
      generation_config: { speech_config: [{ voice: "fixture-voice" }] },
      tools: [{ name: "ask_backend" }],
    });
    expect(create!.headers).toMatchObject({ "x-goog-api-key": "fixture-key" });
    const { expire_time } = token!.body as { expire_time: string };
    expect(Date.parse(expire_time) - Date.now()).toBeLessThanOrEqual(60_000);
    expect(exchange!.url).toContain("/fixture-session:webrtc?auth_token=fixture-token");
    expect(exchange!.headers).not.toHaveProperty("x-goog-api-key");
    expect(exchange!.body).toEqual({ offer_sdp: "fixture-offer" });
  });

  it("refuses a sign-in before any call", async () => {
    const { open, calls } = await fakeProvider();
    const signIn = { kind: "subscription" as const, token: "fixture" };
    await expect(open(undefined, signIn)).rejects.toThrow("Live voice needs a Gemini API key.");
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["a refused session", { create: { status: 429, body: secrets.join() } }, 429, ["create"]],
    ["a redirect", { create: { status: 307 } }, 307, ["create"]],
    ["a refused token", { token: { status: 403 } }, 403, ["create", "token", "delete"]],
    [
      "an oversized answer",
      { create: { body: JSON.stringify({ id: "fixture-session", filler: "x".repeat(300_000) }) } },
      200,
      ["create"],
    ],
    [
      "an unusable answer",
      { exchange: { body: "{}" } },
      200,
      ["create", "token", "exchange", "delete"],
    ],
  ])("reports only the status of %s", async (_, replies, status, made) => {
    const logs = captureLogs();
    const provider = await fakeProvider(replies);
    const error = await provider.open().catch((error: unknown) => error);
    expect(error).toBeInstanceOf(LiveVoiceError);
    expect(error).toMatchObject({ status });
    expect(error).not.toHaveProperty("cause");
    await vi.waitFor(() => expect(provider.steps()).toEqual(made));
    const written = inspect([error, logs.events], { depth: null, showHidden: true });
    for (const secret of secrets) expect(written).not.toContain(secret);
  });

  it.each([
    ["a key it does not know", "API_KEY_INVALID", "refused"],
    ["settings it does not take", "FIELD_INVALID", "unavailable"],
  ])("reads a 400 for %s, without the provider's words", async (_, reason, kind) => {
    const message = "Private words: API_KEY_INVALID";
    const answer = [{ error: { code: 400, message, details: [{ reason }] } }];
    const body = JSON.stringify(answer, null, 2);
    const provider = await fakeProvider({ create: { status: 400, body } });
    const error = await provider.open().catch((error: unknown) => error);
    expect(error).toMatchObject({ status: 400, kind });
    expect(inspect(error, { depth: null, showHidden: true })).not.toContain("Private words");
  });

  it.each([
    ["create", ["create"]],
    ["token", ["create", "token", "delete"]],
    ["exchange", ["create", "token", "exchange", "delete"]],
  ] as const)(
    "stops when aborted during %s, and ends a session already created",
    async (step, made) => {
      const provider = await fakeProvider({ [step]: { silent: true } });
      const controller = new AbortController();
      const opening = expect(provider.open(controller.signal)).rejects.toThrow("aborted");
      await vi.waitFor(() => expect(provider.steps()).toContain(step));
      controller.abort();
      await opening;
      await vi.waitFor(() => expect(provider.steps()).toEqual(made));
    },
  );
});

describe("ending", () => {
  it("deletes the session with the key", async () => {
    const { open, calls } = await fakeProvider();
    await (await open()).remove();
    const { step, url, headers } = calls.at(-1)!;
    expect([step, url]).toEqual(["delete", "/interactions/fixture-session"]);
    expect(headers).toMatchObject({ "x-goog-api-key": "fixture-key" });
  });

  it.each([
    ["refuses", { status: 500, body: secrets.join() }, "500"],
    ["redirects, without following it", { status: 307 }, "307"],
    ["never answers", { silent: true }, "could not end"],
  ])("logs only the status when the provider %s", async (_, reply, status) => {
    const logs = captureLogs();
    const { open, steps } = await fakeProvider({ delete: reply });
    await (await open()).remove();
    expect(steps()).toEqual(["create", "token", "exchange", "delete"]);
    const written = inspect(logs.events, { depth: null });
    expect(written).toContain(status);
    for (const secret of secrets) expect(written).not.toContain(secret);
  });
});
