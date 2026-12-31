import { normalizeContext } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { AgentRunRequest } from "@tangow/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveModelKey } from "./model-auth.js";
import { catalogModel } from "./model-catalog.js";
import {
  modelsForRequest,
  resolveRuntimeModel,
  streamRunModel,
  thinkingLevelFor,
} from "./pi-run-model.js";

const HOUR = 60 * 60_000;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The deployment's OpenRouter default, which Pi's static catalog does not know yet. */
function configuredOpenRouterModel() {
  vi.stubEnv("PI_DEFAULT_PROVIDER", " openrouter ");
  vi.stubEnv("PI_DEFAULT_MODEL", "  stealth/ox-alpha  ");
  return resolveRuntimeModel({ provider: "openrouter", id: "  stealth/ox-alpha  " }).model;
}

describe("the model a run calls", () => {
  it("rejects a missing gateway model before sending its key to OpenRouter", async () => {
    const provider = "vercel-ai-gateway";
    const models = builtinModels();
    const { id } = models
      .getModels("openrouter")
      .find((model) => !models.getModel(provider, model.id))!;
    const fetch = vi.fn(async () => new Response(null, { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    const run = async () =>
      streamRunModel(
        { provider, id, apiKey: "fake-gateway-key" },
        normalizeContext({ messages: [] }),
      ).stream.result();

    await expect.soft(run()).rejects.toThrow(`Unknown model ${provider}/${id}`);
    expect.soft(fetch).not.toHaveBeenCalled();
    expect(catalogModel(provider, id)).toBeUndefined();
  });

  it("runs a configured OpenRouter model missing from the catalog, with reasoning on", () => {
    const model = configuredOpenRouterModel();

    expect(model).toMatchObject({
      id: "stealth/ox-alpha",
      provider: "openrouter",
      reasoning: true,
    });
    // Thinking "off" becomes effort "none", which OpenRouter's mandatory-reasoning models reject.
    expect(thinkingLevelFor(model!)).toBe("medium");
  });

  it("applies the bot's thinking level to a reasoning model, and keeps a plain model off", () => {
    const model = configuredOpenRouterModel()!;

    expect(thinkingLevelFor(model, "high")).toBe("high");
    expect(thinkingLevelFor({ ...model, reasoning: false }, "high")).toBe("off");
  });
});

describe("a subscription sign-in shared by a run and its helper", () => {
  it("refreshes once, from the stored credential, when a helper rotated the token first", async () => {
    // Anthropic rotates the refresh token on every refresh and accepts each one once.
    const unused = new Set(["refresh-0"]);
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const { refresh_token } = JSON.parse(init.body) as { refresh_token: string };
      sent.push(refresh_token);
      if (!unused.delete(refresh_token)) {
        return new Response('{"error":"invalid_grant"}', { status: 400 });
      }
      unused.add(`refresh-${sent.length}`);
      return new Response(
        JSON.stringify({
          access_token: `access-${sent.length}`,
          refresh_token: `refresh-${sent.length}`,
          expires_in: 3600,
        }),
      );
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const row = {
      id: "secret-1",
      ciphertext: JSON.stringify({
        type: "oauth",
        access: "access-0",
        refresh: "refresh-0",
        expires: start + HOUR,
      }),
    };
    const deps = {
      prisma: {
        secret: {
          findFirst: async () => ({ ...row }),
          update: async ({ data }: { data: { ciphertext: string } }) => {
            row.ciphertext = data.ciphertext;
          },
        },
        userModelCredential: { updateMany: async () => ({ count: 0 }) },
      },
      secretStore: {
        load: (ciphertext: string) => ciphertext,
        put: async (plaintext: string) => ({ ciphertext: plaintext }),
      },
    } as unknown as Parameters<typeof resolveModelKey>[0];
    const connect = async (): Promise<AgentRunRequest["model"]> => {
      const resolved = await resolveModelKey(
        deps,
        "user-1",
        "space-1",
        { id: "cred-1", secretId: "secret-1", provider: "anthropic", updatedAt: new Date() },
        "anthropic",
        "claude-sonnet-4-5",
      );
      return {
        provider: "anthropic",
        id: "claude-sonnet-4-5",
        oauth: { credential: resolved.oauth!, update: resolved.updateOAuth },
      };
    };
    // The run and the helper it starts each resolve the sign-in into a model of their own.
    const run = await connect();
    const helper = await connect();
    vi.setSystemTime(start + 2 * HOUR);

    const helperAuth = await modelsForRequest({ model: helper }, "anthropic").getAuth("anthropic");
    const runAuth = await modelsForRequest({ model: run }, "anthropic").getAuth("anthropic");

    expect(helperAuth?.auth.apiKey).toBe("access-1");
    expect(runAuth?.auth.apiKey).toBe("access-1");
    expect(sent).toEqual(["refresh-0"]);
    expect(JSON.parse(row.ciphertext)).toMatchObject({ refresh: "refresh-1" });
  });
});
