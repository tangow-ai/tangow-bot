import type { AgentHarness, ModelCatalogEntry, ModelCredential } from "@tangow/contracts";
import { piChoices } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import {
  botHarnessOptions,
  connectedModelOptions,
  defaultModelLabel,
  harnessChoices,
  parseModelOptionKey,
  thinkingChoices,
} from "./bot-model.js";

const catalog: ModelCatalogEntry[] = [
  {
    provider: "anthropic",
    providerName: "Anthropic",
    id: "claude-a",
    label: "Claude A",
    billing: "api",
    thinkingLevels: ["off", "low", "high"],
  },
  { provider: "anthropic", id: "stand-in", label: "Stand-in", billing: "api", placeholder: true },
];

function credential(partial: Partial<ModelCredential>): ModelCredential {
  return {
    id: "cred-1",
    provider: "anthropic",
    label: "Work",
    hasKey: true,
    isDefault: true,
    ...partial,
  };
}

describe("bot model choices", () => {
  it("expands a catalog connection to its models and keeps a free-form one as one pair", () => {
    const options = connectedModelOptions(
      [
        credential({}),
        credential({ id: "cred-2", provider: "local", label: "Box", modelId: "llama" }),
      ],
      catalog,
    );
    expect(options.map((option) => [option.key, option.label])).toEqual([
      ["anthropic::claude-a", "Anthropic · Claude A"],
      ["local::llama", "Box · llama"],
    ]);
  });

  it("keeps third-party Claude models on Pi and direct Anthropic access on Claude Code", () => {
    const connections = [
      credential({}),
      credential({ provider: "openrouter", modelId: "anthropic/claude-opus-4.6" }),
      credential({ provider: "bedrock", modelId: "us.anthropic.claude-sonnet" }),
      credential({ provider: "local", modelId: "llama" }),
    ];
    expect(
      harnessChoices(
        { credentials: connections, catalog, me: null },
        "local::llama",
        "Auto",
      ).options.map((o) => o.key),
    ).toEqual([
      "openrouter::anthropic/claude-opus-4.6",
      "bedrock::us.anthropic.claude-sonnet",
      "local::llama",
    ]);
    expect(
      harnessChoices(
        { credentials: connections, catalog, me: null },
        "claude-code::opus",
        "Auto",
      ).options.map((o) => o.modelId),
    ).toEqual(["auto", "sonnet", "opus", "haiku"]);
  });
  it("can switch a bot from a harness added by a newer server back to Pi", () => {
    const choices = botHarnessOptions(
      {
        catalog: [],
        credentials: [credential({ provider: "local", modelId: "llama" })],
        me: null,
        routing: {
          auto: false,
          categories: [],
          claudeAutoAvailable: false,
          harnesses: [
            {
              ...piChoices,
              id: "pi-native",
              capabilities: [],
              auto: "available",
              usedByBot: false,
            },
            {
              id: "extra" as AgentHarness,
              label: "Extra",
              auth: "none",
              models: {
                kind: "managed",
                defaultModel: "small",
                options: [{ id: "small", label: "Small" }],
              },
              auto: "unsupported",
              capabilities: [],
              usedByBot: true,
            },
          ],
        },
      },
      "extra::small",
      "Default",
    );
    expect(choices.find((item) => item.label === "Pi")?.value).toBe("local::llama");
  });

  it("offers the thinking levels of the bot's model, or of the space default", () => {
    const me = { defaultProvider: "anthropic", defaultModel: "claude-a" };
    expect(thinkingChoices({ credentials: [], catalog, me }, "")).toEqual({
      levels: ["low", "high"],
      fallback: "medium",
    });
    expect(thinkingChoices({ credentials: [], catalog, me }, "local::llama").levels).toEqual([]);
  });

  it("splits a key at its first separator only", () => {
    expect(parseModelOptionKey("openrouter::meta/llama::free")).toEqual({
      provider: "openrouter",
      modelId: "meta/llama::free",
    });
    expect(parseModelOptionKey("::x")).toBeNull();
  });
});

it("names the inherited Auto default without replacing the fixed fallback label", () => {
  const labels = { default: "Default", auto: "Auto" };
  const settings = {
    catalog,
    credentials: [],
    me: { defaultProvider: "anthropic", defaultModel: "claude-a" },
  };
  expect(
    defaultModelLabel(
      { ...settings, routing: { claudeAutoAvailable: false, auto: true, categories: [] } },
      labels,
    ),
  ).toBe("Default (Auto)");
  expect(
    defaultModelLabel(
      { ...settings, routing: { claudeAutoAvailable: false, auto: false, categories: [] } },
      labels,
    ),
  ).toBe("Default (Claude A)");
  expect(defaultModelLabel({ ...settings, me: null }, labels)).toBe("Default");
});
