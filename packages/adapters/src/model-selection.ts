import type { DecisionProvider } from "@tangow/adapter-kit";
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
  CLAUDE_AUTO_REQUIRES_DECISION,
  CLAUDE_CODE_PROVIDER,
  ClaudeCodeModelSchema,
  ThinkingLevelSchema,
} from "@tangow/contracts";
import {
  isPiProvider,
  MISSING_MODEL_MESSAGE,
  MODEL_PROVIDER_NOT_CONNECTED_MESSAGE,
  UNKNOWN_MODEL_MESSAGE,
} from "@tangow/core";
import type { PrismaClient } from "@tangow/db";
import { findDefaultModelCredential, findModelCategories, findModelCredential } from "@tangow/db";
import { claudeProfile, SIGN_IN_REQUIRED } from "./claude-code-auth.js";
import type { DecisionProviderResolver } from "./decision-provider-factory.js";
import { modelAcceptsImageInput } from "./model-vision.js";
import { listPiCatalog, scriptedCatalogEntry } from "./pi-models.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "./pi-openai-compatible-provider.js";

type ModelCredential = Awaited<ReturnType<typeof findDefaultModelCredential>>;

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

type Scope = Pick<Actor, "userId" | "spaceId">;
type StoredModel = {
  modelProvider: string | null;
  modelId: string | null;
  thinkingLevel: string | null;
};
type MemberModel = { claudeCodeModel: string | null; modelAuto: boolean };
type BotModel = StoredModel & { userId: string };
type Model = { provider: string; modelId: string };
type PiPreference = {
  harness: "pi-native";
  thinkingLevel: ThinkingLevel | null;
} & (
  | { source: "bot"; mode: "fixed"; model: Model }
  | { source: "member"; mode: "fixed" | "auto"; model: null }
);
type ClaudePreference = {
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

type RunModelSnapshot = {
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

export async function modelConnections(
  prisma: PrismaClient,
  scope: Scope,
  choice: AgentModelChoice | RunModelSnapshot,
) {
  const pi = choice.harness === "pi-native";
  const defaults = pi && choice.source !== "snapshot";
  const [overrideCredential, defaultCredential, settings] = await Promise.all([
    pi && choice.model
      ? findModelCredential(prisma, scope, choice.model.provider, choice.model.modelId)
      : null,
    defaults ? findDefaultModelCredential(prisma, scope) : null,
    defaults ? prisma.deploymentSettings.findUnique({ where: { id: "default" } }) : null,
  ]);
  return { overrideCredential, defaultCredential, settings };
}

export async function agentModelSetup(
  prisma: PrismaClient,
  scope: Scope,
  options: { scripted: boolean; deploymentProvider?: string },
  bot?: BotModel,
) {
  const member = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: scope.spaceId, userId: scope.userId } },
    select: memberModelSelect,
  });
  const choice = agentModelChoice(scope.userId, member, bot);
  const { overrideCredential, defaultCredential, settings } = await modelConnections(
    prisma,
    scope,
    choice,
  );
  const credential = choice.source === "bot" ? overrideCredential : defaultCredential;
  const needsModel =
    choice.harness === "pi-native" &&
    !options.scripted &&
    !credential &&
    !(
      options.deploymentProvider &&
      isPiProvider(settings?.defaultModelProvider ?? options.deploymentProvider)
    ) &&
    !(choice.mode === "auto" && (await findModelCategories(prisma, scope)).length > 0);
  return { choice, credential, settings, needsModel };
}

type ModelAccess = { dataDir?: string; decisionProviders?: DecisionProviderResolver };

async function claudeAccess(deps: ModelAccess, scope: Scope, auto: boolean) {
  if (!(await claudeProfile(deps.dataDir ?? "./data", scope.userId)))
    return { error: SIGN_IN_REQUIRED };
  if (!auto) return { provider: undefined };
  const provider = await deps.decisionProviders
    ?.resolve(scope.spaceId, scope.userId)
    .catch(() => null);
  return provider ? { provider } : { error: CLAUDE_AUTO_REQUIRES_DECISION };
}

/** Check a whole send (or a single wake) once. Only execution may ask the decision model. */
export async function agentModelIssue(
  deps: ModelAccess,
  scope: Scope,
  setups: readonly Awaited<ReturnType<typeof agentModelSetup>>[],
) {
  const claude = setups.filter(({ choice }) => choice.harness === "claude-code");
  if (claude.length) {
    const access = await claudeAccess(
      deps,
      scope,
      claude.some(({ choice }) => choice.mode === "auto"),
    );
    if (access.error) return access.error;
  }
  return setups.some((setup) => setup.needsModel) ? "Connect a model to start a run." : null;
}

type RunSelection =
  | {
      model: Model;
      thinkingLevel?: ThinkingLevel | null;
      credential: ModelCredential;
      routing?: RunModelDecision;
    }
  | { error: string };

/** Snapshots are already resolved, even when the original request used Auto. */
export async function resolveRunModel(
  deps: ModelAccess,
  scope: Scope,
  choice: AgentModelChoice | RunModelSnapshot,
  input: Omit<ModelRouteInput, "routing">,
  classify: (provider?: DecisionProvider) => Promise<ModelRouteClassification>,
): Promise<RunSelection> {
  if (choice.source === "snapshot") {
    return {
      model: choice.model,
      credential: input.overrideCredential,
      thinkingLevel: choice.thinkingLevel,
    };
  }
  if (choice.harness === "claude-code") {
    if (choice.mode === "fixed") return { model: choice.model, credential: null };
    const access = await claudeAccess(deps, scope, true);
    if (access.error) return { error: access.error };
    const classification = await classify(access.provider);
    if (!classification.category)
      return {
        error:
          "The Decision Model could not choose a Claude model. Try again or choose a model manually.",
      };
    const aliases = { fast: "haiku", everyday: "sonnet", complex: "opus" } as const;
    const model = { provider: "anthropic", modelId: aliases[classification.category] };
    return {
      model,
      credential: null,
      routing: { mode: "auto", category: classification.category, ...model },
    };
  }
  const routed = routeModel({
    ...input,
    routing:
      choice.mode === "auto"
        ? { mode: "auto", classification: await classify(), thinkingLevel: choice.thinkingLevel }
        : { mode: "fixed", model: choice.model, thinkingLevel: choice.thinkingLevel },
  });
  if (!routed) return { error: MISSING_MODEL_MESSAGE };
  return {
    model: routed.decision,
    credential: routed.credential,
    thinkingLevel: routed.decision.thinkingLevel,
    routing: routed.decision,
  };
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
