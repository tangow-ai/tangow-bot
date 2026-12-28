import type {
  AgentRunModel,
  AgentRunRequest,
  AgentRuntime,
  DecisionProvider,
  HarnessDeclaration,
} from "@tangow/adapter-kit";
import type {
  AgentHarness,
  HarnessDescriptor,
  ModelCategory,
  RunModelDecision,
  ThinkingLevel,
} from "@tangow/contracts";
import { AgentHarnessSchema, ThinkingLevelSchema } from "@tangow/contracts";
import type { Prisma, PrismaClient } from "@tangow/db";
import { claudeCodeHarness } from "./claude-code-harness.js";
import { codexHarness } from "./codex-harness.js";
import type { DecisionProviderResolver } from "./decision-provider-factory.js";
import type { HarnessTransport } from "./harness-transport.js";
import type {
  AgentModelChoice,
  BotModel,
  ModelCredential,
  ModelRouteClassification,
  ModelRouteInput,
  ModelScope,
  RunModelSnapshot,
} from "./model-selection.js";
import { piDefault, piModelChoice } from "./model-selection.js";
import { piHarness } from "./pi-harness.js";
import type { RunWorkers, WorkerTrace } from "./runtime-worker/runtime.js";
import type { EncryptedSecretStore } from "./secrets.js";

export { resolveDirectModel } from "./pi-harness.js";

export type ModelAccess = {
  dataDir?: string;
  decisionProviders?: DecisionProviderResolver;
  prisma: PrismaClient;
  secretStore: EncryptedSecretStore;
};
export type HarnessDeps = ModelAccess & {
  deploymentModelKey?: string;
  runtime: AgentRuntime;
  workers?: RunWorkers;
  /** Exports each run of a controller-hosted harness. */
  trace?: WorkerTrace;
};
export type RunChoice = AgentModelChoice | RunModelSnapshot;
type Model = RunModelSnapshot["model"];
export type RunSelection =
  | {
      model: Model;
      thinkingLevel?: ThinkingLevel | null;
      credential: ModelCredential;
      routing?: RunModelDecision;
    }
  | { error: string };
export type Classify = (provider?: DecisionProvider) => Promise<ModelRouteClassification>;
export type PrepareModel = (input: {
  hasImages: boolean;
  secrets: string[];
  classify: Classify | ModelCategory;
}) => Promise<
  | {
      model: AgentRunModel;
      credential: ModelCredential;
      routing?: RunModelDecision;
      completionTokens?: number;
      resolveCategory: NonNullable<AgentRunRequest["resolveCategory"]>;
    }
  | { error: string }
>;

export type HarnessAdapter = {
  declaration: HarnessDeclaration;
  choices: Pick<HarnessDescriptor, "auth" | "label" | "models">;
  transport:
    | { kind: "worker" }
    | { kind: "controller"; create(dataDir: string, trace?: WorkerTrace): AgentRuntime };
  models:
    | typeof piHarness.models
    | {
        kind: "managed";
        provider: string;
        auto: { requiresDecision: string } | null;
        access(
          deps: ModelAccess,
          scope: ModelScope,
          choice: { mode: RunChoice["mode"] | "category"; model: RunChoice["model"] },
        ): Promise<{ error?: string; provider?: DecisionProvider; apiKey?: string }>;
        select(
          deps: ModelAccess,
          scope: ModelScope,
          choice: AgentModelChoice,
          classify: Classify,
        ): Promise<RunSelection>;
        prepare(selection: Exclude<RunSelection, { error: string }>): AgentRunModel;
      };
};

export const harnessRegistry: {
  readonly [Id in AgentHarness]: HarnessAdapter & { declaration: { name: Id } };
} = {
  "pi-native": piHarness,
  "claude-code": claudeCodeHarness,
  codex: codexHarness,
};

export const defaultHarness = piDefault.harness;

export const memberModelSelect = {
  agentHarness: true,
  harnessModel: true,
  modelAuto: true,
} as const;
type MemberModel = { agentHarness: string; harnessModel: string | null; modelAuto: boolean };

export function harnessCatalog(hasDecision: boolean, owned: Set<string>): HarnessDescriptor[] {
  return Object.values(harnessRegistry).map(({ declaration, choices, models }) => ({
    ...choices,
    id: declaration.name,
    capabilities: declaration.capabilities,
    auto:
      models.kind === "connected"
        ? "available"
        : !models.auto
          ? "unsupported"
          : hasDecision
            ? "available"
            : "requires-decision",
    usedByBot: owned.has(declaration.name),
  }));
}

/** Managed harness IDs double as the legacy provider marker on bots and the wire. */
export function managedHarness(provider: string | null | undefined) {
  const id = AgentHarnessSchema.safeParse(provider).data;
  return id && id !== defaultHarness ? id : null;
}

type ManagedHarness = Exclude<AgentHarness, "pi-native">;

export function managedModel(harness: ManagedHarness, selection: string | null) {
  const { models, choices } = harnessRegistry[harness];
  if (models.kind !== "managed" || choices.models.kind !== "managed")
    throw new Error("Expected a managed harness");
  const modelId = selection ?? choices.models.defaultModel;
  if (modelId === "auto" && models.auto)
    return { mode: "auto", model: null, requiresDecision: models.auto.requiresDecision } as const;
  if (!choices.models.options.some((option) => option.id === modelId)) return null;
  return { mode: "fixed", model: { provider: models.provider, modelId } } as const;
}

function managedChoice(
  source: "bot" | "member",
  harness: ManagedHarness,
  selection: string | null,
  level: string | null = null,
): AgentModelChoice {
  const resolved = managedModel(harness, selection);
  if (!resolved) throw new Error("Unknown harness model");
  const thinkingLevel = ThinkingLevelSchema.nullable().parse(level);
  return resolved.mode === "auto"
    ? { source, harness, mode: "auto", model: null, thinkingLevel }
    : { source, harness, ...resolved, thinkingLevel };
}

export function agentModelChoice(
  userId: string,
  member: MemberModel | null | undefined,
  bot?: BotModel | null,
): AgentModelChoice {
  const own = bot?.userId === userId ? bot : null;
  if (own?.modelProvider && own.modelId) {
    const harness = managedHarness(own.modelProvider);
    return harness
      ? managedChoice("bot", harness, own.modelId, own.thinkingLevel)
      : piModelChoice(own);
  }
  const harness = AgentHarnessSchema.parse(member?.agentHarness ?? defaultHarness);
  return harness === defaultHarness
    ? piModelChoice(own, member?.modelAuto)
    : managedChoice(
        "member",
        harness,
        member?.modelAuto ? "auto" : (member?.harnessModel ?? null),
        own?.thinkingLevel,
      );
}

/** A queued helper may have a model before it starts. Older Pi runs have no harness column. */
export function runModelChoice(
  run: BotModel & {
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
  return harness === defaultHarness
    ? piDefault
    : managedChoice("member", harness, null, choice.thinkingLevel);
}

/** A worker may already have its launcher, in which case it needs no planning service. */
function workerTransport({ runtime, workers }: HarnessDeps): HarnessTransport {
  const descriptor = runtime.describe();
  if (descriptor.capabilities.scripted || (!workers && descriptor.id !== "worker"))
    return { kind: "in-process", runtime };
  return { kind: "worker", workers, runtime };
}

/** Bind each runtime once per executor. Only a worker needs an attempt-specific launch plan. */
export function bindHarnesses(deps: HarnessDeps) {
  const controllers = new Map<AgentHarness, AgentRuntime>();
  for (const { declaration, transport } of Object.values(harnessRegistry)) {
    if (transport.kind === "controller")
      controllers.set(declaration.name, transport.create(deps.dataDir ?? "./data", deps.trace));
  }
  return (choice: RunChoice) => {
    const { declaration, models } = harnessRegistry[choice.harness];
    const controller = controllers.get(choice.harness);
    const transport: HarnessTransport = controller
      ? { kind: "controller", runtime: controller }
      : workerTransport(deps);
    return {
      transport,
      declaration: transport.kind === "in-process" ? undefined : declaration,
      directModel: models.kind === "connected" ? deps.runtime : undefined,
      async loadModel(scope: ModelScope): Promise<PrepareModel> {
        const select = (input: Omit<ModelRouteInput, "routing">, classify: Classify) =>
          resolveRunModel(deps, scope, choice, input, classify);
        const connections = modelConnections(deps.prisma, scope, choice);
        if (models.kind === "connected")
          return models.load(deps, scope, choice, connections, select);
        const input = { ...(await connections), deployment: null };
        return async ({ classify, secrets }) => {
          const access = await models.access(
            deps,
            scope,
            choice.mode === "auto" && typeof classify === "string"
              ? { ...choice, mode: "category" }
              : choice,
          );
          if (access.error) return { error: access.error };
          if (access.apiKey) secrets.push(access.apiKey);
          const selection = await select(input, async () =>
            typeof classify === "string" ? { category: classify } : classify(access.provider),
          );
          if ("error" in selection) return selection;
          const model = models.prepare(selection);
          return {
            model: access.apiKey ? { ...model, apiKey: access.apiKey } : model,
            credential: null,
            routing: selection.routing,
            resolveCategory: async () => ({
              model,
              modelDecision: { mode: "fixed", provider: model.provider, modelId: model.id },
            }),
          };
        };
      },
    };
  };
}

export async function modelConnections(
  prisma: Prisma.TransactionClient,
  scope: ModelScope,
  choice: RunChoice,
) {
  const { models } = harnessRegistry[choice.harness];
  return models.kind === "connected"
    ? models.connections(prisma, scope, choice)
    : { overrideCredential: null, defaultCredential: null, settings: null };
}

export async function agentModelSetup(
  prisma: PrismaClient,
  scope: ModelScope,
  options: { scripted: boolean; deploymentProvider?: string },
  bot?: BotModel,
) {
  const member = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: scope.spaceId, userId: scope.userId } },
    select: memberModelSelect,
  });
  const choice = agentModelChoice(scope.userId, member, bot);
  const { models } = harnessRegistry[choice.harness];
  if (models.kind === "connected") return models.setup(prisma, scope, options, choice);
  return { choice, credential: null, settings: null, needsModel: false };
}

/** Check a whole send (or a single wake) once. Only execution may ask the decision model. */
export async function agentModelIssue(
  deps: ModelAccess,
  scope: ModelScope,
  setups: readonly Awaited<ReturnType<typeof agentModelSetup>>[],
) {
  const checked = new Set<string>();
  for (const { choice } of setups) {
    const { models } = harnessRegistry[choice.harness];
    const key = `${choice.harness}:${choice.mode}:${choice.model?.modelId ?? ""}`;
    if (models.kind !== "managed" || checked.has(key)) continue;
    checked.add(key);
    const access = await models.access(deps, scope, choice);
    if (access.error) return access.error;
  }
  return setups.some((setup) => setup.needsModel) ? "Connect a model to start a run." : null;
}

/** Snapshots are already resolved, even when the original request used Auto. */
export async function resolveRunModel(
  deps: ModelAccess,
  scope: ModelScope,
  choice: RunChoice,
  input: Omit<ModelRouteInput, "routing">,
  classify: Classify,
): Promise<RunSelection> {
  const { models } = harnessRegistry[choice.harness];
  if (choice.source === "snapshot") {
    return {
      model: choice.model,
      credential: models.kind === "connected" ? input.overrideCredential : null,
      thinkingLevel: choice.thinkingLevel,
    };
  }
  return models.kind === "connected"
    ? models.select(choice, input, classify)
    : models.select(deps, scope, choice, classify);
}
