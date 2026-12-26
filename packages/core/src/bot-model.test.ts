import type {
  AgentHarness,
  HarnessDescriptor,
  ModelCatalogEntry,
  ModelCredential,
  ThinkingLevel,
} from "@tangow/contracts";
import { claudeCodeChoices } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import {
  connectedModelOptions,
  defaultModelLabel,
  memoryModelChoices,
  missingModelAccount,
  modelChoiceGroups,
  parseModelOptionKey,
  spaceModelChoices,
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
    const options = modelChoiceGroups({ credentials: connections, catalog, me: null }, false);
    expect(options.map((option) => option.value)).toEqual([
      "",
      "openrouter::anthropic/claude-opus-4.6",
      "bedrock::us.anthropic.claude-sonnet",
      "local::llama",
    ]);
  });

  it.each(["available", "requires-decision", "unsupported"] as const)(
    "offers signed-in managed models before Pi when Auto is %s",
    (auto) => {
      const managed: HarnessDescriptor = {
        id: "extra" as AgentHarness,
        label: "Subscription",
        auth: "claude-cli",
        models: {
          kind: "managed",
          defaultModel: "small",
          options: [{ id: "small", label: "Small" }],
        },
        auto,
        capabilities: [],
        usedByBot: false,
      };
      const settings = {
        catalog: [],
        credentials: [credential({ provider: "local", label: "Box", modelId: "llama" })],
        me: null,
        routing: { auto: true, categories: [], claudeAutoAvailable: false, harnesses: [managed] },
      };
      const inherit = { value: "", group: "", label: "Default · Auto" };
      const local = { value: "local::llama", group: "Box", label: "llama" };
      const connected = [
        ...(auto === "available"
          ? [{ value: "extra::auto", group: "Subscription", label: "Auto" }]
          : []),
        { value: "extra::small", group: "Subscription", label: "Small" },
        local,
      ];
      expect(modelChoiceGroups(settings, true)).toEqual([inherit, ...connected]);
      expect(modelChoiceGroups(settings, false)).toEqual([inherit, local]);

      const autoChoice = { value: "auto", group: "", label: "Auto" };
      const space = spaceModelChoices(settings, true, "Auto");
      expect(space.options).toEqual([autoChoice, ...connected]);
      expect(space.categoryOptions.map((option) => option.key)).toEqual(["local::llama"]);
      expect(spaceModelChoices(settings, false, "Auto").options).toEqual([autoChoice, local]);
    },
  );

  it("hides the memory picker on older servers and when there is no choice to make", () => {
    const me = { defaultProvider: null, defaultModel: null };
    const labels = { own: "Own", unavailable: "Unavailable" };
    const connected = credential({ provider: "local", modelId: "llama" });
    const settings = {
      me,
      credentials: [connected],
      catalog: [{ provider: "local", id: "llama", label: "Llama", billing: "" }],
    };
    expect(memoryModelChoices(settings, false, labels)).toBeNull();
    expect(
      memoryModelChoices(
        { ...settings, me: { ...me, memoryModel: null }, credentials: [] },
        false,
        labels,
      ),
    ).toBeNull();
  });

  it("shows a retired memory model as unavailable while offering its provider's current models", () => {
    const provider = "test";
    const memoryModel = { provider, modelId: "retired" };
    const choices = memoryModelChoices(
      {
        me: { memoryModel, defaultModel: null, defaultProvider: null },
        credentials: [credential(memoryModel)],
        catalog: [{ provider, id: "current", label: "Current", billing: "" }],
      },
      false,
      { own: "Own", unavailable: "Unavailable" },
    );
    expect(choices?.label).toBe("retired · Unavailable");
    expect(choices?.options.map((option) => option.label)).toEqual(["Own", "Current"]);
  });

  it("moves ChatGPT models to Codex only on a server with that harness, keeping them in space Auto", () => {
    const codex: HarnessDescriptor = {
      id: "codex",
      label: "ChatGPT/Codex",
      auth: "connections",
      models: {
        kind: "managed",
        defaultModel: "gpt-a",
        options: [{ id: "gpt-a", label: "GPT A" }],
      },
      auto: "unsupported",
      capabilities: [],
      usedByBot: false,
    };
    const chatgpt = { provider: "openai-codex", providerName: "ChatGPT", billing: "plan" };
    const settings = {
      catalog: [{ ...chatgpt, id: "gpt-a", label: "GPT A" }],
      credentials: [credential({ provider: "openai-codex", label: "ChatGPT" })],
      me: null,
      routing: { auto: false, categories: [], claudeAutoAvailable: false, harnesses: [codex] },
    };
    const values = (choices: { value: string }[]) => choices.map((choice) => choice.value);
    expect(values(modelChoiceGroups(settings, false))).toEqual(["", "codex::gpt-a"]);
    const space = spaceModelChoices(settings, false, "Auto");
    expect(values(space.options)).toEqual(["auto", "codex::gpt-a"]);
    expect(space.categoryOptions.map((option) => option.key)).toEqual(["openai-codex::gpt-a"]);

    const older = { ...settings, routing: { ...settings.routing, harnesses: undefined } };
    expect(values(modelChoiceGroups(older, false))).toEqual(["", "openai-codex::gpt-a"]);
    expect(values(modelChoiceGroups({ ...settings, credentials: [] }, true))).toEqual([""]);
  });

  it("keeps a disconnected override selected until the owner replaces it", () => {
    const choices = modelChoiceGroups(
      { credentials: [], catalog, me: null },
      false,
      "local::llama",
    );
    expect(choices.find((choice) => choice.value === "local::llama")?.label).toBe(
      "llama · Unavailable",
    );
  });

  it("offers the thinking levels of the bot's model, or of the space default", () => {
    const me = { defaultProvider: "anthropic", defaultModel: "claude-a" };
    expect(thinkingChoices({ credentials: [], catalog, me }, "")).toEqual({
      levels: ["low", "high"],
      fallback: "medium",
    });
    expect(thinkingChoices({ credentials: [], catalog, me }, "local::llama").levels).toEqual([]);
  });

  it("offers a managed harness's thinking levels for every model it runs", () => {
    const harness = (
      id: AgentHarness,
      thinkingLevels?: ThinkingLevel[],
      defaultThinkingLevel?: ThinkingLevel,
    ): HarnessDescriptor => ({
      id,
      label: id,
      auth: "none",
      models: {
        kind: "managed",
        defaultModel: "small",
        options: [{ id: "small", label: "Small" }],
        thinkingLevels,
        defaultThinkingLevel,
      },
      auto: "available",
      capabilities: [],
      usedByBot: false,
    });
    const settings = {
      catalog,
      credentials: [],
      me: { defaultProvider: "claude-code", defaultModel: "auto" },
      routing: {
        auto: false,
        categories: [],
        claudeAutoAvailable: true,
        harnesses: [
          harness("claude-code", ["off", "low", "max"], "medium"),
          harness("codex", ["high"]),
        ],
      },
    };
    const levels = (key: string) => thinkingChoices(settings, key).levels;
    expect(levels("claude-code::small")).toEqual(["low", "max"]);
    expect(levels("claude-code::auto")).toEqual(["low", "max"]);
    expect(thinkingChoices(settings, "")).toEqual({ levels: ["low", "max"], fallback: "medium" });
    // A harness whose default depends on the model names no default level.
    expect(thinkingChoices(settings, "codex::small")).toEqual({ levels: ["high"], fallback: null });
  });

  it("splits a key at its first separator only", () => {
    expect(parseModelOptionKey("openrouter::meta/llama::free")).toEqual({
      provider: "openrouter",
      modelId: "meta/llama::free",
    });
    expect(parseModelOptionKey("::x")).toBeNull();
  });
});

describe("missing model account", () => {
  const settings = { catalog: [], credentials: [], me: null };

  it("asks for Claude only after sign-in resolves and neither sign-in nor a key is available", () => {
    const key = "claude-code::sonnet";
    expect(missingModelAccount(settings, undefined, key)).toBeNull();
    expect(missingModelAccount(settings, false, key)).toEqual({
      provider: "claude-code",
      name: "Claude",
      reason: "missing",
    });
    expect(missingModelAccount(settings, true, key)).toBeNull();
    const withKey = { ...settings, credentials: [credential({})] };
    expect(missingModelAccount(withKey, false, key)).toBeNull();
  });

  it("asks for the ChatGPT connection for Codex even when Claude is signed in", () => {
    const key = "codex::gpt-a";
    expect(missingModelAccount(settings, true, key)).toEqual({
      provider: "openai-codex",
      name: "ChatGPT",
      reason: "missing",
    });
    const connected = { ...settings, credentials: [credential({ provider: "openai-codex" })] };
    expect(missingModelAccount(connected, false, key)).toBeNull();
  });

  it("ignores the fixed default in Auto but still checks a pinned Pi provider by its brand", () => {
    const claude: HarnessDescriptor = {
      ...claudeCodeChoices,
      label: "Claude CLI",
      id: "claude-code",
      auto: "available",
      capabilities: [],
      usedByBot: false,
    };
    const fixed = {
      me: { defaultProvider: "claude-code", defaultModel: "auto" },
      routing: { auto: false, categories: [], claudeAutoAvailable: true, harnesses: [claude] },
      credentials: [],
      catalog: [
        { provider: "local", providerName: "Box", id: "llama", label: "Llama", billing: "api" },
      ],
    };
    expect(missingModelAccount(fixed, false, "")).toEqual({
      provider: "claude-code",
      name: "Claude",
      reason: "missing",
    });
    const auto = { ...fixed, routing: { ...fixed.routing, auto: true } };
    expect(missingModelAccount(auto, false, "")).toBeNull();
    expect(missingModelAccount(auto, false, "local::llama")).toEqual({
      provider: "local",
      name: "Box",
      reason: "missing",
    });
    const connected = {
      ...auto,
      credentials: [credential({ provider: "local", modelId: "other" })],
    };
    expect(missingModelAccount(connected, false, "local::llama")).toBeNull();
    // A custom endpoint's protocol is no name a person would recognise.
    expect(missingModelAccount(auto, false, "openai-compatible::my-model")).toEqual({
      provider: "openai-compatible",
      name: null,
      reason: "missing",
    });
  });

  it("asks to reconnect an account that is there but no longer signs in", () => {
    const broken = (provider: string) => credential({ provider, needsReconnect: true });
    const chatgpt = { ...settings, credentials: [broken("openai-codex")] };
    expect(missingModelAccount(chatgpt, true, "codex::gpt-a")).toEqual({
      provider: "openai-codex",
      name: "ChatGPT",
      reason: "reconnect",
    });
    // One working connection to the provider is enough.
    const oneWorks = {
      ...chatgpt,
      credentials: [...chatgpt.credentials, credential({ provider: "openai-codex" })],
    };
    expect(missingModelAccount(oneWorks, true, "codex::gpt-a")).toBeNull();

    const key = "claude-code::opus";
    expect(missingModelAccount(settings, false, key, true)).toEqual({
      provider: "claude-code",
      name: "Claude",
      reason: "reconnect",
    });
    const revoked = { ...settings, credentials: [broken("anthropic")] };
    expect(missingModelAccount(revoked, false, key)).toEqual({
      provider: "anthropic",
      name: "Claude",
      reason: "reconnect",
    });
    expect(missingModelAccount(revoked, true, key)).toBeNull();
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
  ).toBe("Default · Auto");
  expect(
    defaultModelLabel(
      { ...settings, routing: { claudeAutoAvailable: false, auto: false, categories: [] } },
      labels,
    ),
  ).toBe("Default · Claude A");
  expect(defaultModelLabel({ ...settings, me: null }, labels)).toBe("Default");
});
