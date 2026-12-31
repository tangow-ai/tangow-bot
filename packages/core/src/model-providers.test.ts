import type { ModelCatalogEntry } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import {
  featuredModelProviders,
  providerModelId,
  selectedProviderOutsideSearchResults,
  speakingVoices,
} from "./model-providers.js";

function provider(provider: string): ModelCatalogEntry {
  return {
    provider,
    providerName: provider,
    id: `${provider}-model`,
    label: `${provider} model`,
    billing: "",
  };
}

describe("speakingVoices", () => {
  it("drops only a provider that says it cannot speak, and its key", () => {
    const speaking = [{ id: "older-server" }, { id: "speaks", synthesize: true }];
    const keys = [{ provider: "older-server" }, { provider: "not-in-catalog" }];
    expect(
      speakingVoices(
        [...speaking, { id: "live-only", synthesize: false }],
        [{ provider: "live-only" }, ...keys],
      ),
    ).toEqual({ catalog: speaking, credentials: keys });
  });
});

describe("providerModelId", () => {
  it("keeps a saved choice on reconnect and preselects a model for a new catalog connection", () => {
    const catalog = [
      provider("other"),
      provider("hosted"),
      { ...provider("hosted"), id: "second" },
    ];
    expect(providerModelId(catalog, "hosted", "second")).toBe("second");
    expect(providerModelId(catalog, "hosted")).toBe("hosted-model");
  });

  it("never substitutes a catalog placeholder for a server model ID", () => {
    const catalog = [provider("openai-compatible")];
    expect(providerModelId(catalog, "openai-compatible")).toBe("");
    expect(providerModelId(catalog, "openai-compatible", "custom")).toBe("custom");
  });
});

describe("featuredModelProviders", () => {
  it("shows popular providers in a stable order", () => {
    const providers = [
      provider("azure"),
      provider("vercel-ai-gateway"),
      provider("google"),
      provider("openai"),
      provider("anthropic"),
      provider("openai-codex"),
      provider("openrouter"),
    ];

    expect(featuredModelProviders(providers, "openrouter").map((entry) => entry.provider)).toEqual([
      "openrouter",
      "openai-codex",
      "anthropic",
      "openai",
      "google",
      "vercel-ai-gateway",
    ]);
  });

  it("fills missing popular slots from the catalog", () => {
    const providers = [
      provider("azure"),
      provider("openrouter"),
      provider("bedrock"),
      provider("anthropic"),
    ];

    expect(featuredModelProviders(providers, "openrouter").map((entry) => entry.provider)).toEqual([
      "openrouter",
      "anthropic",
      "azure",
      "bedrock",
    ]);
  });

  it("keeps a non-featured selected provider visible", () => {
    const providers = [
      provider("openrouter"),
      provider("openai-codex"),
      provider("anthropic"),
      provider("openai"),
      provider("google"),
      provider("vercel-ai-gateway"),
      provider("local"),
    ];

    expect(featuredModelProviders(providers, "local").map((entry) => entry.provider)).toEqual([
      "openrouter",
      "openai-codex",
      "anthropic",
      "openai",
      "google",
      "local",
    ]);
  });
});

describe("selectedProviderOutsideSearchResults", () => {
  it("returns the active provider separately from unrelated search results", () => {
    const providers = [provider("openrouter"), provider("anthropic"), provider("bedrock")];

    expect(
      selectedProviderOutsideSearchResults(providers.slice(1), providers, "openrouter"),
    ).toMatchObject({ provider: "openrouter" });
  });

  it("returns nothing when the active provider matches the search", () => {
    const providers = [provider("openrouter"), provider("anthropic")];

    expect(
      selectedProviderOutsideSearchResults(providers, providers, "openrouter"),
    ).toBeUndefined();
  });
});
