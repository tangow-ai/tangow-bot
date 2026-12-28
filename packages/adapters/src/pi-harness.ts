import type { AgentRunModel } from "@tangow/adapter-kit";
import { PI_NATIVE_HARNESS } from "@tangow/adapter-kit";
import {
  CODEX_PROVIDER,
  CODEX_SIGN_IN_REQUIRED,
  directModelProvider,
  ModelCategorySchema,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  piChoices,
  ThinkingLevelSchema,
} from "@tangow/contracts";
import {
  isPiProvider,
  MISSING_MODEL_MESSAGE,
  STORED_MODEL_UNAVAILABLE_MESSAGE,
} from "@tangow/core";
import type { Prisma, PrismaClient } from "@tangow/db";
import { findDefaultModelCredential, findModelCategories, findModelCredential } from "@tangow/db";
import { resolveDeploymentModel } from "./deployment-model.js";
import type {
  Classify,
  HarnessDeps,
  PrepareModel,
  RunChoice,
  RunSelection,
} from "./harness-registry.js";
import { deploymentKeyFor, resolveModelKey } from "./model-auth.js";
import { catalogModel } from "./model-catalog.js";
import type {
  AgentModelChoice,
  ModelCredential,
  ModelRouteInput,
  ModelScope,
} from "./model-selection.js";
import { piDefault, piModelChoice, routeModel } from "./model-selection.js";
import { resolveCompletionMaxTokens } from "./pi-runtime-limits.js";

export const piHarness = {
  declaration: PI_NATIVE_HARNESS,
  choices: piChoices,
  transport: { kind: "worker" },
  models: {
    kind: "connected",
    setup: connectedModelSetup,
    connections: readConnections,
    select: selectConnectedModel,
    load: loadConnectedModels,
  },
} as const;

async function readConnections(
  prisma: Prisma.TransactionClient,
  scope: ModelScope,
  choice: RunChoice,
) {
  const defaults = choice.source !== "snapshot";
  const [overrideCredential, defaultCredential, settings] = await Promise.all([
    choice.model
      ? findModelCredential(prisma, scope, choice.model.provider, choice.model.modelId)
      : null,
    defaults ? findDefaultModelCredential(prisma, scope) : null,
    defaults ? prisma.deploymentSettings.findUnique({ where: { id: "default" } }) : null,
  ]);
  return { overrideCredential, defaultCredential, settings };
}

async function connectedModelSetup(
  prisma: PrismaClient,
  scope: ModelScope,
  options: { scripted: boolean; deploymentProvider?: string },
  choice: AgentModelChoice,
) {
  const { overrideCredential, defaultCredential, settings } = await readConnections(
    prisma,
    scope,
    choice,
  );
  const credential = choice.source === "bot" ? overrideCredential : defaultCredential;
  const needsModel =
    !options.scripted &&
    !credential &&
    !(
      options.deploymentProvider &&
      isPiProvider(settings?.defaultModelProvider ?? options.deploymentProvider)
    ) &&
    !(choice.mode === "auto" && (await findModelCategories(prisma, scope)).length > 0);
  return { choice, credential, settings, needsModel };
}

async function selectConnectedModel(
  choice: AgentModelChoice,
  input: Omit<ModelRouteInput, "routing">,
  classify: Classify,
): Promise<RunSelection> {
  const routed = routeModel({
    ...input,
    routing:
      choice.mode === "auto"
        ? {
            mode: "auto",
            // With no category assigned, every answer leads to the default model.
            classification: input.categories?.length
              ? await classify()
              : { fallback: "category_unassigned" },
            thinkingLevel: choice.thinkingLevel,
          }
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

function deployment(deps: HarnessDeps) {
  if (deps.deploymentModelKey) return resolveDeploymentModel();
  return deps.runtime.describe().capabilities.scripted
    ? { provider: "scripted", model: "scripted" }
    : null;
}

async function connectedModel(
  deps: HarnessDeps,
  scope: ModelScope,
  { model, credential, thinkingLevel }: Exclude<RunSelection, { error: string }>,
  secrets?: string[],
  snapshot = false,
): Promise<AgentRunModel> {
  const { provider, modelId } = model;
  const resolved = await resolveModelKey(
    deps,
    scope.userId,
    scope.spaceId,
    credential,
    provider,
    modelId,
    (values) => secrets?.push(...values),
  );
  secrets?.push(...resolved.redact);
  return {
    provider,
    id: modelId,
    apiKey: resolved.oauth ? undefined : resolved.apiKey,
    baseUrl: resolved.baseUrl,
    reasoning: resolved.reasoning,
    maxTokens: resolved.maxTokens,
    contextWindow: resolved.contextWindow,
    acceptsImages: resolved.acceptsImages,
    maxImagesPerPrompt: resolved.maxImagesPerPrompt,
    thinkingLevel: snapshot ? thinkingLevel : (thinkingLevel ?? resolved.thinkingLevel ?? null),
    oauth: resolved.oauth
      ? { credential: resolved.oauth, update: resolved.updateOAuth }
      : undefined,
  };
}

/** The controller's compactor and team chat judge always use a connected model. */
export async function resolveDirectModel(
  deps: HarnessDeps,
  scope: ModelScope & { botId?: string },
) {
  const override = scope.botId
    ? await deps.prisma.bot.findFirst({
        where: { id: scope.botId, userId: scope.userId, spaceId: scope.spaceId },
        select: { modelProvider: true, modelId: true, thinkingLevel: true },
      })
    : null;
  const own = override && {
    ...override,
    modelProvider: override.modelProvider && directModelProvider(override.modelProvider),
  };
  const pi =
    own?.modelProvider && !isPiProvider(own.modelProvider) ? piDefault : piModelChoice(own);
  const connections = await readConnections(deps.prisma, scope, pi);
  // Codex never falls back to another connection or a deployment key, and neither do its direct calls.
  if (override?.modelProvider === CODEX_PROVIDER && !connections.overrideCredential)
    throw new Error(CODEX_SIGN_IN_REQUIRED);
  const selected = routeModel({
    ...connections,
    deployment: deps.deploymentModelKey ? resolveDeploymentModel() : null,
    routing: { mode: "fixed", model: pi.model, thinkingLevel: pi.thinkingLevel },
  });
  if (!selected) {
    if (deps.runtime.describe().capabilities.scripted)
      return connectedModel(deps, scope, {
        model: { provider: "scripted", modelId: "scripted" },
        credential: null,
      });
    throw new Error(MISSING_MODEL_MESSAGE);
  }
  return connectedModel(deps, scope, {
    model: selected.decision,
    thinkingLevel: selected.decision.thinkingLevel,
    credential: selected.credential,
  });
}

function categoryModel(row: Awaited<ReturnType<typeof findModelCategories>>[number]) {
  return {
    category: ModelCategorySchema.parse(row.category),
    modelId: row.modelId,
    thinkingLevel: ThinkingLevelSchema.nullable().parse(row.thinkingLevel),
    credential: { ...row.credential, defaultModel: row.modelId, isDefault: false },
  };
}

async function storedConnectionAvailable(
  deps: HarnessDeps,
  scope: ModelScope,
  credential: ModelCredential,
  provider: string,
) {
  if (!credential)
    return (
      Boolean(deploymentKeyFor(deps, provider)) || provider === "scripted" || provider === "local"
    );
  return Boolean(
    await deps.prisma.secret.findFirst({
      where: { id: credential.secretId, userId: scope.userId, spaceId: null },
      select: { id: true },
    }),
  );
}

async function loadConnectedModels(
  deps: HarnessDeps,
  scope: ModelScope,
  choice: RunChoice,
  connectionsLoad: ReturnType<typeof readConnections>,
  select: (input: Omit<ModelRouteInput, "routing">, classify: Classify) => Promise<RunSelection>,
): Promise<PrepareModel> {
  const [connections, rows] = await Promise.all([
    connectionsLoad,
    choice.mode === "auto" ? findModelCategories(deps.prisma, scope) : [],
  ]);
  return async ({ hasImages, secrets, classify }) => {
    const { defaultCredential, overrideCredential } = connections;
    if (
      choice.source === "snapshot" &&
      !(await storedConnectionAvailable(deps, scope, overrideCredential, choice.model.provider))
    )
      return { error: STORED_MODEL_UNAVAILABLE_MESSAGE };
    const imageCapability = async (credential: ModelCredential) => {
      if (
        !hasImages ||
        choice.mode !== "auto" ||
        !credential?.defaultModel ||
        credential.provider !== OPENAI_COMPATIBLE_PROVIDER_ID
      )
        return undefined;
      const resolved = await resolveModelKey(
        deps,
        scope.userId,
        scope.spaceId,
        credential,
        credential.provider,
        credential.defaultModel,
        (values) => secrets.push(...values),
      );
      return resolved.acceptsImages;
    };
    const categories = await Promise.all(
      rows.map(categoryModel).map(async (row) => ({
        ...row,
        acceptsImages: await imageCapability(row.credential),
      })),
    );
    const selection = await select(
      {
        ...connections,
        deployment: deployment(deps),
        categories,
        hasImages,
        defaultAcceptsImages: await imageCapability(defaultCredential),
      },
      typeof classify === "string" ? async () => ({ category: classify }) : classify,
    );
    if ("error" in selection) return selection;
    const model = await connectedModel(
      deps,
      scope,
      selection,
      secrets,
      choice.source === "snapshot",
    );
    return {
      model,
      credential: selection.credential,
      routing: selection.routing,
      completionTokens: resolveCompletionMaxTokens(
        catalogModel(model.provider, model.id)?.maxTokens,
        model.maxTokens,
      ),
      resolveCategory: async (category) => {
        const [connections, rows] = await Promise.all([
          readConnections(deps.prisma, scope, piDefault),
          findModelCategories(deps.prisma, scope),
        ]);
        const selected = routeModel({
          ...connections,
          deployment: deployment(deps),
          routing: { mode: "category", category },
          categories: rows.map(categoryModel),
        });
        if (!selected) throw new Error(MISSING_MODEL_MESSAGE);
        const model = await connectedModel(
          deps,
          scope,
          {
            model: selected.decision,
            credential: selected.credential,
            thinkingLevel: selected.decision.thinkingLevel,
          },
          secrets,
        );
        return {
          model,
          modelDecision: { ...selected.decision, thinkingLevel: model.thinkingLevel },
        };
      },
    };
  };
}
