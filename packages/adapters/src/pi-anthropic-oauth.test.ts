import { createHash } from "node:crypto";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import {
  createManualAnthropicOAuthLogin,
  MAX_ANTHROPIC_TOKEN_RESPONSE_BYTES,
} from "./pi-anthropic-oauth.js";

describe("manual Anthropic OAuth", () => {
  it("keeps each concurrent login's PKCE verifier out of the browser and echoes its own state", async () => {
    const attempts = new Map<string, URL>();
    const login = createManualAnthropicOAuthLogin({
      fetch: vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        const { code, state, code_verifier, redirect_uri } = JSON.parse(String(init?.body));
        const url = attempts.get(code)!;
        expect(redirect_uri).toBe("http://localhost:53692/callback");
        expect(url.searchParams.get("redirect_uri")).toBe(redirect_uri);
        expect(url.href).not.toContain(code_verifier);
        expect(url.searchParams.get("code_challenge")).toBe(
          createHash("sha256").update(code_verifier).digest("base64url"),
        );
        expect(state).toBeTruthy();
        expect(state).toBe(url.searchParams.get("state"));
        return Response.json({
          access_token: `access-${code}`,
          refresh_token: `refresh-${code}`,
          expires_in: 3600,
        });
      }),
    });

    const [first, second] = await Promise.all([
      login(
        interactionFor((url) => {
          attempts.set("one", url);
          return `one#${url.searchParams.get("state")}`;
        }),
      ),
      login(
        interactionFor((url) => {
          attempts.set("two", url);
          return "two";
        }),
      ),
    ]);

    expect(first.access).toBe("access-one");
    expect(second.access).toBe("access-two");
    expect(attempts.get("one")?.searchParams.get("state")).not.toBe(
      attempts.get("two")?.searchParams.get("state"),
    );
  });

  it.each(["wrong-state", ""])(
    "rejects a callback with invalid state %j before exchange",
    async (state) => {
      const fetch = vi.fn();
      const login = createManualAnthropicOAuthLogin({ fetch });
      await expect(
        login(interactionFor(`http://localhost:53692/callback?code=x&state=${state}`)),
      ).rejects.toThrow(/state mismatch/i);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    Response.json({ access_token: "  ", refresh_token: "refresh", expires_in: 3600 }),
    Response.json({ access_token: "access", refresh_token: "", expires_in: 3600 }),
    new Response("malformed-response"),
  ])("rejects invalid credentials without returning the provider payload", async (response) => {
    const login = createManualAnthropicOAuthLogin({ fetch: vi.fn().mockResolvedValue(response) });
    await expect(login(interactionFor("code"))).rejects.toThrow(
      "Anthropic token exchange returned an invalid credential.",
    );
  });

  it("rejects and cancels a declared oversized token response", async () => {
    const response = new Response("oversized", {
      headers: { "content-length": String(MAX_ANTHROPIC_TOKEN_RESPONSE_BYTES + 1) },
    });
    const cancel = vi.spyOn(response.body!, "cancel");
    const login = createManualAnthropicOAuthLogin({
      fetch: vi.fn().mockResolvedValue(response),
    });

    await expect(login(interactionFor("code"))).rejects.toThrow(
      "Anthropic token exchange response is too large.",
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not wait past cancellation when an oversized body cancel hangs", async () => {
    let cancelStarted = false;
    const hangingBody = new ReadableStream<Uint8Array>({
      cancel() {
        cancelStarted = true;
        return new Promise(() => undefined);
      },
    });
    const abort = new AbortController();
    const login = createManualAnthropicOAuthLogin({
      fetch: vi.fn(async () => {
        setTimeout(() => abort.abort(), 20);
        return new Response(hangingBody, {
          headers: { "content-length": String(MAX_ANTHROPIC_TOKEN_RESPONSE_BYTES + 1) },
        });
      }),
    });

    const started = Date.now();
    await expect(login(interactionFor("code", abort.signal))).rejects.toThrow(
      "Anthropic token exchange response is too large.",
    );
    expect(cancelStarted).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("caps a streamed token response without a content length", async () => {
    const login = createManualAnthropicOAuthLogin({
      fetch: vi
        .fn()
        .mockResolvedValue(new Response(new Uint8Array(MAX_ANTHROPIC_TOKEN_RESPONSE_BYTES + 1))),
    });

    await expect(login(interactionFor("code"))).rejects.toThrow(
      "Anthropic token exchange response is too large.",
    );
  });

  it("uses the request deadline while reading the token response", async () => {
    const requestSignals: AbortSignal[] = [];
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{"));
        },
      }),
    );
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      requestSignals.push(init?.signal as AbortSignal);
      return response;
    });
    const login = createManualAnthropicOAuthLogin({
      fetch: fetch as typeof globalThis.fetch,
    });
    const controller = new AbortController();
    const result = login(interactionFor("code", controller.signal));
    controller.abort(new Error("login cancelled"));

    await expect(result).rejects.toThrow("login cancelled");
    expect(requestSignals[0]?.aborted).toBe(true);
  });
});

function interactionFor(
  input: string | ((url: URL) => string),
  signal = new AbortController().signal,
): AuthInteraction {
  let url: URL;
  return {
    signal,
    async prompt() {
      return typeof input === "string" ? input : input(url);
    },
    notify(event) {
      if (event.type === "auth_url") {
        url = new URL(event.url);
        expect(event.url).toMatch(/^https:\/\/claude\.ai\/oauth\/authorize\?/);
      }
    },
  };
}
