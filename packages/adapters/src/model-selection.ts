import type {
  Actor,
  AgentHarness,
  ModelCategory,
  RunModelDecision,
  ThinkingLevel,
} from "@tangow/contracts";
import { ThinkingLevelSchema } from "@tangow/contracts";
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
    (item) => !item.placeholder && item.provider === provider && item.id === modelId,
  );
}

export async function validateConnectedModelChoice(
  prisma: PrismaClient,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId: string,
  purpose: "memory" | "category" = "category",
) {
  const credential = await findModelCredential(prisma, actor, provider, modelId);
  return connectedModelIssue(credential, provider, modelId, purpose);
}

export function connectedModelIssue(
  credential: ModelCredential,
  provider: string,
  modelId: string,
  purpose: "memory" | "category",
) {
  if (!credential || (purpose === "memory" && credential.authFailedAt))
    return MODEL_PROVIDER_NOT_CONNECTED_MESSAGE;
  // A custom server only advertises the model saved with this connection.
  const available =
    provider === OPENAI_COMPATIBLE_PROVIDER_ID
      ? credential.defaultModel === modelId
      : isCatalogModelChoice(provider, modelId);
  return available ? undefined : UNKNOWN_MODEL_MESSAGE;
}

export type ModelRouteClassification =
  | { category: ModelCategory; fallback?: never }
  | {
      category?: never;
      fallback: "no_decision_provider" | "decision_failed" | "category_unassigned";
    };

export type ModelScope = Pick<Actor, "userId" | "spaceId">;
type StoredModel = {
  modelProvider: string | null;
  modelId: string | null;
  thinkingLevel: string | null;
};

export type BotModel = StoredModel & { userId: string };
type Model = { provider: string; modelId: string };
type PiPreference = {
  harness: "pi-native";
  thinkingLevel: ThinkingLevel | null;
} & (
  | { source: "bot"; mode: "fixed"; model: Model }
  | { source: "member"; mode: "fixed" | "auto"; model: null }
);
type ManagedPreference = {
  thinkingLevel: ThinkingLevel | null;
  harness: Exclude<AgentHarness, "pi-native">;
  source: "bot" | "member";
} & ({ mode: "auto"; model: null } | { mode: "fixed"; model: Model });
export type AgentModelChoice = PiPreference | ManagedPreference;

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

export function piModelChoice(own: StoredModel | null, auto = false): PiPreference {
  const thinkingLevel = ThinkingLevelSchema.nullable().parse(own?.thinkingLevel ?? null);
  if (own?.modelProvider && own.modelId) {
    return {
      source: "bot",
      harness: "pi-native",
      mode: "fixed",
      model: { provider: own.modelProvider, modelId: own.modelId },
      thinkingLevel,
    };
  }
  return { ...piDefault, mode: auto ? "auto" : "fixed", thinkingLevel };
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
