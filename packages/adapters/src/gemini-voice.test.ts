import { afterEach, expect, it, vi } from "vitest";
import { GeminiVoiceProvider } from "./gemini-voice.js";

const context = {
  operationId: "test",
  traceId: "test",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ["accepts a key that can use the live model", ["models/other", "models/gemini-live-1"], true],
  ["refuses a key without the live model", ["models/other", "models/gemini-live-1-lite"], false],
  ["refuses a key without any model", undefined, false],
])("%s", async (_, names, ok) => {
  const fetch = vi.fn(async () => Response.json({ models: names?.map((name) => ({ name })) }));
  vi.stubGlobal("fetch", fetch);
  expect(await new GeminiVoiceProvider().verify("fixture-key", context)).toEqual({ ok });
  expect(fetch).toHaveBeenCalledWith(
    expect.not.stringContaining("fixture-key"),
    expect.objectContaining({
      // A followed redirect would hand the key to another host.
      redirect: "manual",
      headers: { "x-goog-api-key": "fixture-key" },
    }),
  );
});

it.each([400, 401, 403])(
  "refuses a key that the provider answers with %i, without its words",
  async (status) => {
    const theirs = JSON.stringify({ error: { message: "API key not valid." } });
    vi.stubGlobal("fetch", async () => new Response(theirs, { status }));
    expect(await new GeminiVoiceProvider().verify("fixture-key", context)).toEqual({ ok: false });
  },
);

it("says why the check failed when the key is not the cause", async () => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 429 }));
  expect(await new GeminiVoiceProvider().verify("fixture-key", context)).toEqual({
    ok: false,
    message: expect.stringContaining("rate-limiting"),
  });
});

it("keeps a key that cannot be sent out of the error", async () => {
  const { ok, message } = await new GeminiVoiceProvider().verify("fixture\nkey", context);
  expect({ ok, message }).toEqual({ ok: false, message: expect.any(String) });
  expect(message).not.toContain("fixture");
});
