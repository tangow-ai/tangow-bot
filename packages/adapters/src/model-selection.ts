import type {
  Actor,
  AgentHarness,
  ClaudeCodeModel,
  ModelCategory,
  RunModelDecision,
  ThinkingLevel,
} from "@tangow/contracts";
import {
  AgentHarnessSchema,
  CLAUDE_CODE_PROVIDER,
  ClaudeCodeModelSchema,
  ThinkingLevelSchema,
} from "@tangow/contracts";
import {
  isPiProvider,
  MODEL_PROVIDER_NOT_CONNECTED_MESSAGE,
  UNKNOWN_MODEL_MESSAGE,
} from "@tangow/core";
import type { findDefaultModelCredential, PrismaClient } from "@tangow/db";
import { findModelCredential } from "@tangow/db";
import { modelAcceptsImageInput } from "./model-vision.js";
import { listPiCatalog, scriptedCatalogEntry } from "./pi-models.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "./pi-openai-compatible-provider.js";

export type ModelCredential = Awaited<ReturnType<typeof findDefaultModelCredential>>;

export function isCatalogModelChoice(provider: string, modelId: string) {
  return [...listPiCatalog(), scriptedCatalogEntry].some(
    (item) => item.provider === provider && item.id === modelId,
  );
}

export async function validateConnectedModelChoice(
  prisma: PrismaClient,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId: string,
) {
  const credential = await findModelCredential(prisma, actor, provider);
  if (!credential) return MODEL_PROVIDER_NOT_CONNECTED_MESSAGE;
  if (isCatalogModelChoice(provider, modelId)) return undefined;
  // Free-form saved IDs only resolve at runtime for openai-compatible connections.
  if (provider !== OPENAI_COMPATIBLE_PROVIDER_ID) {
    return UNKNOWN_MODEL_MESSAGE;
  }
  const savedChoice = await prisma.spaceModelPreference.findFirst({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      modelId,
      credential: { userId: actor.userId, provider },
    },
    select: { id: true },
  });
  return savedChoice ? undefined : UNKNOWN_MODEL_MESSAGE;
}

export type ModelRouteClassification =
  | { category: ModelCategory; fallback?: never }
  | { category?: never; fallback: "no_decision_provider" | "decision_failed" };

export type ModelScope = Pick<Actor, "userId" | "spaceId">;
type StoredModel = {
  modelProvider: string | null;
  modelId: string | null;
  thinkingLevel: string | null;
};
type MemberModel = { claudeCodeModel: string | null; modelAuto: boolean };
export type BotModel = StoredModel & { userId: string };
type Model = { provider: string; modelId: string };
type PiPreference = {
  harness: "pi-native";
  thinkingLevel: ThinkingLevel | null;
} & (
  | { source: "bot"; mode: "fixed"; model: Model }
  | { source: "member"; mode: "fixed" | "auto"; model: null }
);
type ClaudePreference = {
  thinkingLevel?: never;
  harness: "claude-code";
  source: "bot" | "member";
} & (
  | { mode: "auto"; model: null }
  | { mode: "fixed"; model: { provider: "anthropic"; modelId: Exclude<ClaudeCodeModel, "auto"> } }
);
export type AgentModelChoice = PiPreference | ClaudePreference;

export const piDefault = {
  source: "member",
  harness: "pi-native",
  mode: "fixed",
  model: null,
  thinkingLevel: null,
} as const satisfies PiPreference;

export type RunModelSnapshot = {
  source: "snapshot";
  harness: AgentHarness;
  mode: "fixed";
  model: Model;
  thinkingLevel: ThinkingLevel | null;
};

export const memberModelSelect = { claudeCodeModel: true, modelAuto: true } as const;

function claudeChoice(source: ClaudePreference["source"], selection: string): ClaudePreference {
  const modelId = ClaudeCodeModelSchema.parse(selection);
  return modelId === "auto"
    ? { source, harness: "claude-code", mode: "auto", model: null }
    : { source, harness: "claude-code", mode: "fixed", model: { provider: "anthropic", modelId } };
}

/** Decode the storage markers here. An incomplete or shared bot inherits the caller's choice. */
export function agentModelChoice(
  userId: string,
  member: MemberModel | null | undefined,
  bot?: BotModel | null,
): AgentModelChoice {
  const own = bot?.userId === userId ? bot : null;
  if (own?.modelProvider && own.modelId) {
    if (own.modelProvider === CLAUDE_CODE_PROVIDER) return claudeChoice("bot", own.modelId);
    return {
      source: "bot",
      harness: "pi-native",
      mode: "fixed",
      model: { provider: own.modelProvider, modelId: own.modelId },
      thinkingLevel: ThinkingLevelSchema.nullable().parse(own.thinkingLevel ?? null),
    };
  }
  if (member?.claudeCodeModel) return claudeChoice("member", member.claudeCodeModel);
  // A member's Pi default lives on their credential in this space.
  return {
    ...piDefault,
    mode: member?.modelAuto ? "auto" : "fixed",
    thinkingLevel: ThinkingLevelSchema.nullable().parse(own?.thinkingLevel ?? null),
  };
}

/** A queued helper may have a model before it starts. Older Pi runs have no harness column. */
export function runModelChoice(
  run: StoredModel & {
    userId: string;
    startedAt: Date | null;
    agentHarness: string | null;
    bot: BotModel;
    space: { memberships: MemberModel[] };
  },
): AgentModelChoice | RunModelSnapshot {
  if (run.modelProvider && run.modelId) {
    return {
      source: "snapshot",
      harness: AgentHarnessSchema.parse(run.agentHarness ?? "pi-native"),
      mode: "fixed",
      model: { provider: run.modelProvider, modelId: run.modelId },
      thinkingLevel: ThinkingLevelSchema.nullable().parse(run.thinkingLevel ?? null),
    };
  }
  const choice = agentModelChoice(run.userId, run.space?.memberships[0], run.bot);
  // An attempt may have claimed its harness and yielded before resolving a model.
  const harness = AgentHarnessSchema.parse(
    run.agentHarness ?? (run.startedAt ? "pi-native" : choice.harness),
  );
  if (choice.harness === harness) return choice;
  return harness === "claude-code" ? claudeChoice("member", "sonnet") : piDefault;
}

export type ModelRouteInput = {
  overrideCredential: ModelCredential;
  defaultCredential: ModelCredential;
  settings: { defaultModelProvider: string | null; defaultModelId: string | null } | null;
  deployment: { provider: string; model: string } | null;
  routing:
    | { mode: "fixed"; model?: Model | null; thinkingLevel?: ThinkingLevel | null }
    | {
        mode: "auto";
        classification: ModelRouteClassification;
        thinkingLevel?: ThinkingLevel | null;
      }
    | { mode: "category"; category: ModelCategory };
  categories?: Array<{
    category: ModelCategory;
    modelId: string;
    thinkingLevel: RunModelDecision["thinkingLevel"];
    credential: NonNullable<ModelCredential>;
    acceptsImages?: boolean;
  }>;
  hasImages?: boolean;
  defaultAcceptsImages?: boolean;
};

/** Inputs contain only authorized connections; missing configuration remains an explicit failure. */
export function routeModel(
  input: ModelRouteInput,
): { decision: RunModelDecision; credential: ModelCredential } | null {
  const { overrideCredential, defaultCredential, settings, deployment, routing } = input;
  const { mode } = routing;
  const thinkingLevel = routing.mode === "category" ? null : (routing.thinkingLevel ?? null);
  if (routing.mode === "fixed" && routing.model && overrideCredential) {
    return {
      decision: { mode, ...routing.model, thinkingLevel },
      credential: overrideCredential,
    };
  }
  const requestedCategory =
    routing.mode === "category"
      ? routing.category
      : routing.mode === "auto"
        ? routing.classification.category
        : undefined;
  let fallback: RunModelDecision["fallback"] =
    routing.mode === "auto" ? routing.classification.fallback : undefined;
  const compatible = (provider: string, modelId: string, acceptsImages?: boolean) =>
    !input.hasImages || modelAcceptsImageInput(provider, modelId, acceptsImages);
  if (mode !== "fixed") {
    for (const category of new Set([requestedCategory, "everyday"])) {
      if (!category) continue;
      const assignment = input.categories?.find((item) => item.category === category);
      if (!assignment) {
        fallback ??= "category_unassigned";
        continue;
      }
      if (
        !compatible(assignment.credential.provider, assignment.modelId, assignment.acceptsImages)
      ) {
        fallback = "capability_mismatch";
        continue;
      }
      return {
        decision: {
          mode,
          requestedCategory,
          category: assignment.category,
          provider: assignment.credential.provider,
          modelId: assignment.modelId,
          thinkingLevel: assignment.thinkingLevel ?? null,
          ...(fallback ? { fallback } : {}),
        },
        credential: assignment.credential,
      };
    }
  }
  const provider =
    defaultCredential?.provider ?? settings?.defaultModelProvider ?? deployment?.provider;
  const modelId = defaultCredential?.defaultModel ?? settings?.defaultModelId ?? deployment?.model;
  if (
    !provider ||
    !modelId ||
    (!defaultCredential && !isPiProvider(provider)) ||
    (mode !== "fixed" && !compatible(provider, modelId, input.defaultAcceptsImages))
  )
    return null;
  return {
    decision: {
      mode,
      ...(mode !== "fixed" ? { requestedCategory, ...(fallback ? { fallback } : {}) } : {}),
      provider,
      modelId,
      thinkingLevel: routing.mode === "fixed" && routing.model ? null : thinkingLevel,
    },
    credential: defaultCredential,
  };
}
