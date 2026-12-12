import type {
  AgentRunModel,
  AgentRunRequest,
  AgentRuntime,
  DecisionProvider,
  HarnessDeclaration,
} from "@tangow/adapter-kit";
import type { AgentHarness, RunModelDecision, ThinkingLevel } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { claudeCodeHarness } from "./claude-code-harness.js";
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
import { agentModelChoice, memberModelSelect, piDefault } from "./model-selection.js";
import { piHarness } from "./pi-harness.js";
import type { RunWorkers } from "./runtime-worker/runtime.js";
import type { EncryptedSecretStore } from "./secrets.js";

export { resolveDirectModel } from "./pi-harness.js";

export type ModelAccess = { dataDir?: string; decisionProviders?: DecisionProviderResolver };
export type HarnessDeps = ModelAccess & {
  prisma: PrismaClient;
  secretStore: EncryptedSecretStore;
  deploymentModelKey?: string;
  runtime: AgentRuntime;
  workers?: RunWorkers;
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
  classify: Classify;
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

/** Managed sessions own their authentication. Only connected models use Tangow credentials. */
export type HarnessAdapter = {
  declaration: HarnessDeclaration;
  transport: { kind: "worker" } | { kind: "controller"; create(dataDir: string): AgentRuntime };
  models:
    | typeof piHarness.models
    | {
        kind: "managed";
        access(
          deps: ModelAccess,
          scope: ModelScope,
          auto: boolean,
        ): Promise<{ error?: string; provider?: DecisionProvider }>;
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
};

export const defaultHarness = piDefault.harness;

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
      controllers.set(declaration.name, transport.create(deps.dataDir ?? "./data"));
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
        return async ({ classify }) => {
          const selection = await select(input, classify);
          if ("error" in selection) return selection;
          const model = models.prepare(selection);
          return {
            model,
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

export async function modelConnections(prisma: PrismaClient, scope: ModelScope, choice: RunChoice) {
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
  for (const id of new Set(setups.map(({ choice }) => choice.harness))) {
    const { models } = harnessRegistry[id];
    if (models.kind !== "managed") continue;
    const auto = setups.some(({ choice }) => choice.harness === id && choice.mode === "auto");
    const access = await models.access(deps, scope, auto);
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
