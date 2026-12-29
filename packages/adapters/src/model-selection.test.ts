import type { Actor } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { describe, expect, it, vi } from "vitest";
import { agentModelChoice, runModelChoice } from "./harness-registry.js";
import { routeModel, validateConnectedModelChoice } from "./model-selection.js";

type SelectionInput = Parameters<typeof routeModel>[0];

function credential(provider: string, defaultModel: string | null) {
  return {
    id: `credential-${provider}`,
    userId: "user-1",
    provider,
    label: provider,
    secretId: `secret-${provider}`,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    isDefault: false,
    defaultModel,
  };
}

const spaceCredential = credential("space-provider", "space-model");
const overrideCredential = credential("bot-provider", "stored-model");
const bot = {
  mode: "fixed",
  model: { provider: "bot-provider", modelId: "bot-model" },
  thinkingLevel: "high",
} as const;
const defaults: SelectionInput = {
  routing: { mode: "fixed" },
  overrideCredential: null,
  defaultCredential: spaceCredential,
  settings: { defaultModelProvider: "settings-provider", defaultModelId: "settings-model" },
  deployment: { provider: "deployment-provider", model: "deployment-model" },
};

describe("effective agent model", () => {
  const gateway = {
    userId: "owner",
    modelProvider: "openrouter",
    modelId: "anthropic/claude-sonnet",
    thinkingLevel: "high",
  };
  const auto = { agentHarness: "pi-native", harnessModel: null, modelAuto: true };

  it("keeps a gateway override on Pi even when the owner prefers Claude Code", () => {
    expect(
      agentModelChoice(
        "owner",
        { agentHarness: "claude-code", harnessModel: null, modelAuto: true },
        gateway,
      ),
    ).toMatchObject({
      harness: "pi-native",
      mode: "fixed",
      model: { provider: "openrouter", modelId: "anthropic/claude-sonnet" },
    });
  });

  it("inherits Pi Auto for an incomplete override, keeping only the owner's effort", () => {
    expect(agentModelChoice("owner", auto, { ...gateway, modelId: null })).toMatchObject({
      harness: "pi-native",
      mode: "auto",
      model: null,
      thinkingLevel: "high",
    });
    expect(agentModelChoice("caller", auto, gateway)).toMatchObject({
      harness: "pi-native",
      mode: "auto",
      model: null,
      thinkingLevel: null,
    });
  });

  it("uses the caller's Claude alias on a shared bot", () => {
    expect(
      agentModelChoice(
        "caller",
        { agentHarness: "claude-code", harnessModel: "opus", modelAuto: false },
        gateway,
      ),
    ).toMatchObject({
      harness: "claude-code",
      mode: "fixed",
      model: { provider: "anthropic", modelId: "opus" },
      thinkingLevel: null,
    });
  });

  it("runs a ChatGPT model pinned as codex on the Codex harness, which has no Auto", () => {
    const codex = { ...gateway, modelProvider: "codex", modelId: "gpt-6-sol" };
    expect(agentModelChoice("owner", auto, codex)).toEqual({
      source: "bot",
      harness: "codex",
      mode: "fixed",
      model: { provider: "openai-codex", modelId: "gpt-6-sol" },
      thinkingLevel: "high",
    });
    expect(() => agentModelChoice("owner", auto, { ...codex, modelId: "auto" })).toThrow(
      "Unknown harness model",
    );
  });

  it("keeps a pre-migration queued helper on its saved Pi model after a switch to Claude", () => {
    expect(
      runModelChoice({
        ...gateway,
        startedAt: null,
        agentHarness: null,
        bot: { ...gateway, modelProvider: "claude-code", modelId: "auto" },
        space: { memberships: [auto] },
      }),
    ).toMatchObject({
      source: "snapshot",
      harness: "pi-native",
      mode: "fixed",
      model: { provider: "openrouter", modelId: "anthropic/claude-sonnet" },
      thinkingLevel: "high",
    });
  });
});

describe("configured model selection", () => {
  it.each<{
    name: string;
    input: Partial<SelectionInput>;
    expected: object | null;
  }>([
    {
      name: "uses the bot's model with its own credential",
      input: { routing: bot, overrideCredential },
      expected: {
        credential: overrideCredential,
        decision: {
          mode: "fixed",
          provider: "bot-provider",
          modelId: "bot-model",
          thinkingLevel: "high",
        },
      },
    },
    {
      name: "drops override thinking when its provider has no credential",
      input: { routing: bot },
      expected: {
        credential: spaceCredential,
        decision: {
          mode: "fixed",
          provider: "space-provider",
          modelId: "space-model",
          thinkingLevel: null,
        },
      },
    },
    {
      name: "keeps bot thinking with the Space default",
      input: { routing: { mode: "fixed", thinkingLevel: "high" } },
      expected: {
        credential: spaceCredential,
        decision: {
          mode: "fixed",
          provider: "space-provider",
          modelId: "space-model",
          thinkingLevel: "high",
        },
      },
    },
    {
      name: "uses settings before deployment defaults without inventing a credential",
      input: { defaultCredential: null },
      expected: {
        credential: null,
        decision: {
          mode: "fixed",
          provider: "settings-provider",
          modelId: "settings-model",
          thinkingLevel: null,
        },
      },
    },
    {
      name: "does not route an unassigned Pi Auto category to Anthropic directly",
      input: {
        defaultCredential: null,
        settings: null,
        deployment: { provider: "anthropic", model: "claude-sonnet" },
        routing: { mode: "auto", classification: { category: "fast" } },
      },
      expected: null,
    },
    {
      name: "uses a gateway Claude deployment when no stored configuration exists",
      input: {
        defaultCredential: null,
        settings: null,
        deployment: { provider: "openrouter", model: "anthropic/claude-sonnet" },
      },
      expected: {
        credential: null,
        decision: {
          mode: "fixed",
          provider: "openrouter",
          modelId: "anthropic/claude-sonnet",
          thinkingLevel: null,
        },
      },
    },
    {
      name: "leaves missing configuration for the caller's runtime fallback or failure path",
      input: { defaultCredential: null, settings: null, deployment: null },
      expected: null,
    },
  ])("$name", ({ input, expected }) => {
    expect(routeModel({ ...defaults, ...input })).toEqual(expected);
  });
});

describe("connected model validation", () => {
  const actor: Pick<Actor, "userId" | "spaceId"> = {
    userId: "user-1",
    spaceId: "space-1",
  };

  it("accepts another Azure model through a saved connection after Pi renames its provider", async () => {
    const prisma = {
      spaceModelPreference: { findFirst: async () => null },
      userModelCredential: {
        findFirst: async () => credential("azure-openai-responses", "gpt-4o"),
      },
    } as unknown as PrismaClient;
    await expect(
      validateConnectedModelChoice(prisma, actor, "azure-openai-responses", "gpt-6.1-sol"),
    ).resolves.toBeUndefined();
  });

  it("accepts catalog and saved free-form models but rejects unavailable choices", async () => {
    const catalogPrisma = {
      spaceModelPreference: { findFirst: async () => null },
      userModelCredential: { findFirst: async () => credential("xai", null) },
    } as unknown as PrismaClient;
    await expect(
      validateConnectedModelChoice(catalogPrisma, actor, "xai", "grok-4.6"),
    ).resolves.toBeUndefined();
    await expect(
      validateConnectedModelChoice(catalogPrisma, actor, "xai", "not-a-model"),
    ).resolves.toBe("Unknown model for that provider");

    const preferenceFindFirst = vi.fn(
      async (args: {
        where: {
          spaceId?: string;
          userId?: string;
          modelId?: string;
          credential?: { provider?: string; userId?: string };
        };
      }) => {
        if (args.where.modelId) {
          if (
            args.where.spaceId === actor.spaceId &&
            args.where.userId === actor.userId &&
            args.where.modelId === "private-model" &&
            args.where.credential?.provider === "openai-compatible" &&
            args.where.credential?.userId === actor.userId
          ) {
            return { id: "saved-private-model" };
          }
          return null;
        }
        if (args.where.credential?.provider === "openai-compatible") {
          return {
            credential: credential("openai-compatible", "newest-model"),
            isDefault: true,
            modelId: "newest-model",
          };
        }
        return null;
      },
    );
    const customPrisma = {
      spaceModelPreference: { findFirst: preferenceFindFirst },
      userModelCredential: { findFirst: async () => null },
    } as unknown as PrismaClient;
    await expect(
      validateConnectedModelChoice(customPrisma, actor, "openai-compatible", "private-model"),
    ).resolves.toBeUndefined();
    expect(preferenceFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          spaceId: actor.spaceId,
          userId: actor.userId,
          modelId: "private-model",
          credential: { userId: actor.userId, provider: "openai-compatible" },
        }),
        select: { id: true },
      }),
    );
    await expect(
      validateConnectedModelChoice(customPrisma, actor, "openai-compatible", "missing-model"),
    ).resolves.toBe("Unknown model for that provider");

    const disconnectedPrisma = {
      spaceModelPreference: { findFirst: async () => null },
      userModelCredential: { findFirst: async () => null },
    } as unknown as PrismaClient;
    await expect(
      validateConnectedModelChoice(disconnectedPrisma, actor, "anthropic", "claude-opus-4-6"),
    ).resolves.toBe("Connect that model provider first");
  });
});

describe("category routing", () => {
  const categories: NonNullable<SelectionInput["categories"]> = [
    { category: "fast", modelId: "fast-model", thinkingLevel: "low", credential: spaceCredential },
    {
      category: "everyday",
      modelId: "daily-model",
      thinkingLevel: null,
      credential: spaceCredential,
    },
    {
      category: "complex",
      modelId: "deep-model",
      thinkingLevel: "high",
      credential: spaceCredential,
    },
  ];
  it.each<{ name: string; input: Partial<SelectionInput>; expected: object | null }>([
    {
      name: "Auto fast",
      input: { routing: { mode: "auto", classification: { category: "fast" } } },
      expected: {
        mode: "auto",
        requestedCategory: "fast",
        category: "fast",
        provider: "space-provider",
        modelId: "fast-model",
        thinkingLevel: "low",
      },
    },
    {
      name: "explicit category with Auto off",
      input: { routing: { mode: "category", category: "complex" }, overrideCredential },
      expected: {
        mode: "category",
        requestedCategory: "complex",
        category: "complex",
        provider: "space-provider",
        modelId: "deep-model",
        thinkingLevel: "high",
      },
    },
    ...(["no_decision_provider", "decision_failed"] as const).map((fallback) => ({
      name: fallback,
      input: {
        routing: { mode: "auto", classification: { fallback } },
      } satisfies Partial<SelectionInput>,
      expected: {
        mode: "auto",
        category: "everyday",
        provider: "space-provider",
        modelId: "daily-model",
        thinkingLevel: null,
        fallback,
      },
    })),
    {
      name: "unassigned category uses everyday",
      input: { categories: [categories[1]!] },
      expected: {
        mode: "auto",
        requestedCategory: "fast",
        category: "everyday",
        provider: "space-provider",
        modelId: "daily-model",
        thinkingLevel: null,
        fallback: "category_unassigned",
      },
    },
    {
      name: "unassigned everyday uses fixed",
      input: { categories: [] },
      expected: {
        mode: "auto",
        requestedCategory: "fast",
        provider: "space-provider",
        modelId: "space-model",
        thinkingLevel: null,
        fallback: "category_unassigned",
      },
    },
    {
      name: "image mismatch uses everyday",
      input: {
        hasImages: true,
        categories: [
          categories[0]!,
          {
            category: "everyday",
            modelId: "gpt-4o",
            thinkingLevel: null,
            credential: credential("openai", "gpt-4o"),
          },
        ],
      },
      expected: {
        mode: "auto",
        requestedCategory: "fast",
        category: "everyday",
        provider: "openai",
        modelId: "gpt-4o",
        thinkingLevel: null,
        fallback: "capability_mismatch",
      },
    },
    {
      name: "image mismatch uses compatible fixed",
      input: { hasImages: true, defaultCredential: credential("openai", "gpt-4o") },
      expected: {
        mode: "auto",
        requestedCategory: "fast",
        provider: "openai",
        modelId: "gpt-4o",
        thinkingLevel: null,
        fallback: "capability_mismatch",
      },
    },
    { name: "no compatible model fails", input: { hasImages: true }, expected: null },
  ])("$name", ({ input, expected }) => {
    expect(
      routeModel({
        ...defaults,
        categories,
        routing: { mode: "auto", classification: { category: "fast" } },
        ...input,
      })?.decision ?? null,
    ).toEqual(expected);
  });
});
