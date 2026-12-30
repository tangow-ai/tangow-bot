import type { AgentRunModel } from "@tangow/adapter-kit";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@tangow/contracts";
import type { Prisma } from "@tangow/db";
import { findModelCategories, sharedWithFilter } from "@tangow/db";
import { MarkdownMemoryStore } from "@tangow/memory";
import type { HarnessDeps, ModelAccess } from "./harness-registry.js";
import {
  agentModelChoice,
  bindHarnesses,
  defaultHarness,
  memberModelSelect,
  modelConnections,
} from "./harness-registry.js";
import { localMemoryOnly, memoryLabels } from "./memory-tools.js";
import { connectedModelIssue } from "./model-selection.js";
import { ModelSignInError, parseModelSecret } from "./pi-oauth.js";

/**
 * Resolve the bot's own model for a memory task outside a chat run.
 * `signedOut` is true only for a hosted model. A missing connection may have been local.
 */
export async function memoryHarness(
  deps: HarnessDeps,
  scope: { userId: string; spaceId: string },
  choice: ReturnType<typeof agentModelChoice>,
  secrets: string[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  // A missing fixed connection must never send private history to a different model.
  const bindRun = bindHarnesses(deps);
  const { transport, loadModel } = bindRun(
    choice.harness === "pi-native" && choice.model
      ? { ...choice, source: "snapshot", mode: "fixed", model: choice.model }
      : choice,
  );
  const prepare = await loadModel(scope);
  signal.throwIfAborted();
  const selected = await prepare({
    hasImages: false,
    secrets,
    classify: "everyday",
  }).catch((error: unknown) => {
    if (error instanceof ModelSignInError) return error;
    throw error;
  });
  signal.throwIfAborted();
  if (selected instanceof ModelSignInError)
    return { bindRun, error: selected.message, signedOut: true };
  // Claude Code and Codex are always hosted.
  if ("error" in selected)
    return { bindRun, error: selected.error, signedOut: choice.harness !== defaultHarness };
  return {
    bindRun,
    model: selected.model,
    runtime: transport.runtime,
    cli: transport.kind === "controller",
  };
}

/**
 * Undefined keeps the default. Null signals an unavailable saved model.
 * Pass no parent only when the bot's own model is known to be hosted.
 */
export async function memoryModel(
  purpose: "search" | "night",
  { prisma }: ModelAccess,
  actor: { userId: string; spaceId: string },
  parent: AgentRunModel | undefined,
  bindRun: ReturnType<typeof bindHarnesses>,
  secrets: string[],
) {
  if (parent && localMemoryOnly(parent)) return;
  const { userId } = actor;
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      memoryModelProvider: true,
      memoryModelId: true,
      nightModelProvider: true,
      nightModelId: true,
    },
  });
  const modelProvider = purpose === "night" ? user.nightModelProvider : user.memoryModelProvider;
  const modelId = purpose === "night" ? user.nightModelId : user.memoryModelId;
  if (!modelProvider || !modelId) return;

  // A fixed choice belongs to the author even when the bot belongs to someone else.
  const choice = agentModelChoice(userId, null, {
    userId,
    modelProvider,
    modelId,
    thinkingLevel: null,
  });
  if (!choice.model) return null;
  // Resolve exactly this pair. Ordinary bot overrides can silently inherit a space default.
  const { transport, loadModel } = bindRun({
    ...choice,
    source: "snapshot",
    mode: "fixed",
    model: choice.model,
  });
  const prepare = await loadModel(actor);
  const selected = await prepare({
    hasImages: false,
    secrets,
    classify: async () => ({ fallback: "no_decision_provider" }),
  });
  if ("error" in selected) return null;
  if (
    choice.harness === "pi-native" &&
    connectedModelIssue(selected.credential, modelProvider, modelId, "memory")
  )
    return null;
  return {
    runtime: transport.runtime,
    cli: transport.kind === "controller",
    model: selected.model,
  };
}

type Credential = { provider: string; secretId: string };

export async function recallScope(
  deps: ModelAccess,
  actor: { userId: string; spaceId: string },
  bot: { id: string; userId: string },
  primary: boolean,
) {
  const { prisma } = deps;
  const { userId, spaceId } = actor;
  const own = bot.userId === userId;
  const shared =
    !own &&
    (await prisma.bot.findFirst({
      where: { id: bot.id, ...sharedWithFilter(userId, spaceId) },
      select: { id: true },
    }));
  if (!own && !shared) throw new Error("Bot no longer shared");
  const allMemory = primary && own;
  const others = allMemory ? await remoteMemoryBots(deps, userId, { id: { not: bot.id } }) : [];
  return {
    userId,
    spaceId,
    botId: bot.id,
    ownerId: bot.userId,
    allMemory,
    sharedBotIds: shared ? [bot.id] : [],
    botIds: [bot.id, ...others.map(({ id }) => id)],
    memoryBots: memoryLabels(others.filter((other) => other.visibility === "private")),
  };
}

export function createMemoryStore(
  prisma: ModelAccess["prisma"],
  secretStore: ModelAccess["secretStore"],
) {
  return new MarkdownMemoryStore(prisma, async (tx, userId, id) => {
    const bots = await remoteMemoryBots({ prisma: tx, secretStore }, userId, {
      id,
      visibility: "private",
    });
    return bots.length === 1;
  });
}

export async function remoteMemoryBots(
  {
    prisma,
    secretStore,
  }: { prisma: Prisma.TransactionClient; secretStore: ModelAccess["secretStore"] },
  userId: string,
  filter: Prisma.BotWhereInput,
  primaryBotId?: string,
) {
  // Many bots inherit the same connection. Decrypt its endpoint only once per recall.
  const endpoints = new Map<string, boolean>();
  async function local(credential: Credential) {
    const { provider } = credential;
    if (provider !== OPENAI_COMPATIBLE_PROVIDER_ID) return localMemoryOnly({ provider, id: "" });
    const known = endpoints.get(credential.secretId);
    if (known !== undefined) return known;
    const row = await prisma.secret.findFirst({
      where: { id: credential.secretId, userId, spaceId: null },
      select: { ciphertext: true },
    });
    if (!row) return true;
    let restricted: boolean;
    try {
      const secret = parseModelSecret(secretStore.load(row.ciphertext, credential.secretId));
      restricted =
        secret.kind !== "openai_compatible" ||
        localMemoryOnly({ provider, id: "", baseUrl: secret.baseUrl });
    } catch {
      restricted = true;
    }
    endpoints.set(credential.secretId, restricted);
    return restricted;
  }

  const others = await prisma.bot.findMany({
    where: {
      AND: filter,
      userId,
      archivedAt: null,
      space: { deletingAt: null, memberships: { some: { userId } } },
    },
    select: {
      id: true,
      name: true,
      visibility: true,
      spaceId: true,
      userId: true,
      modelProvider: true,
      modelId: true,
      thinkingLevel: true,
      space: {
        select: { name: true, memberships: { where: { userId }, select: memberModelSelect } },
      },
    },
  });
  const bots = [];
  for (const other of others) {
    let choice: ReturnType<typeof agentModelChoice>;
    try {
      choice = agentModelChoice(userId, other.space.memberships[0], other);
    } catch (error) {
      if (other.id === primaryBotId) throw error;
      // A stale model selection must not prevent searching unrelated threads.
      continue;
    }
    if (choice.harness === "pi-native") {
      const account = { userId, spaceId: other.spaceId };
      const { overrideCredential, defaultCredential, settings } = await modelConnections(
        prisma,
        account,
        choice,
      );
      if (
        choice.model &&
        localMemoryOnly({ provider: choice.model.provider, id: choice.model.modelId })
      )
        continue;
      const credential = overrideCredential ?? defaultCredential;
      if (
        credential
          ? await local(credential)
          : localMemoryOnly({ provider: settings?.defaultModelProvider ?? "", id: "" })
      )
        continue;
      // Automatic routing can choose any assigned category on the next turn.
      if (choice.mode === "auto") {
        const routes = await findModelCategories(prisma, account);
        if ((await Promise.all(routes.map((route) => local(route.credential)))).some(Boolean))
          continue;
      }
    }
    bots.push({
      id: other.id,
      name: other.name,
      visibility: other.visibility,
      spaceId: other.spaceId,
      spaceName: other.space.name,
      choice,
    });
  }
  return bots;
}
