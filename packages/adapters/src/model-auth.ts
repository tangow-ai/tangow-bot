import type {
  AgentModelOAuthCredential,
  AgentModelOAuthUpdate,
  AgentRunRequest,
} from "@tangow/adapter-kit";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { findModelCredential } from "@tangow/db";
import { resolveDeploymentModel } from "./deployment-model.js";
import { catalogContextWindow } from "./model-catalog.js";
import { modelIdSupportsImages } from "./model-vision.js";
import { toOAuthCredential } from "./pi-credentials.js";
import {
  parseModelSecret,
  resolveModelAuth,
  secretValuesToRedact,
  serializeModelSecret,
} from "./pi-oauth.js";
import type { EncryptedSecretStore } from "./secrets.js";

type ModelAuthDeps = {
  prisma: PrismaClient;
  secretStore: EncryptedSecretStore;
  deploymentModelKey?: string;
};

const modelCredentialLocks = new Map<string, Promise<void>>();

/**
 * The deployment key is a bearer credential for exactly one vendor, so it is handed out
 * only when the provider that won the resolution above is that vendor. A provider named
 * by deployment settings or a bot override gets no key rather than another vendor's.
 */
export function deploymentKeyFor(deps: ModelAuthDeps, provider: string): string | undefined {
  if (!deps.deploymentModelKey) return undefined;
  return provider === resolveDeploymentModel().provider ? deps.deploymentModelKey : undefined;
}

/**
 * Only an OpenAI-compatible connection stores a context window, so every other provider would
 * leave history sizing on its message-count fallback. Fill the gap from the model catalog, which
 * already knows the window, and leave it unset for a model the catalog does not carry.
 */
export async function resolveModelKey(
  ...args: Parameters<typeof resolveCredentialModelKey>
): Promise<Awaited<ReturnType<typeof resolveCredentialModelKey>>> {
  const resolved = await resolveCredentialModelKey(...args);
  if (resolved.contextWindow !== undefined) return resolved;
  const [, , , , provider, modelId] = args;
  return { ...resolved, contextWindow: catalogContextWindow(provider, modelId) };
}

/** The member's own subscription sign-in, refreshed and saved under its lock. Never a deployment key. */
export async function subscriptionToken(
  { prisma, secretStore }: Pick<ModelAuthDeps, "prisma" | "secretStore">,
  scope: { userId: string; spaceId: string },
  provider: string,
  modelId = "",
): Promise<string | undefined> {
  const credential = await findModelCredential(prisma, scope, provider, modelId);
  if (!credential) return undefined;
  const resolved = await resolveModelKey(
    { prisma, secretStore },
    scope.userId,
    scope.spaceId,
    credential,
    provider,
    modelId,
  ).catch(() => null);
  return resolved?.oauth && resolved.apiKey;
}

async function resolveCredentialModelKey(
  deps: ModelAuthDeps,
  userId: string,
  spaceId: string,
  credential: {
    id: string;
    secretId: string;
    provider: string;
    updatedAt: Date;
    authFailedAt?: Date | null;
    defaultModel?: string | null;
    supportsImages?: boolean;
  } | null,
  provider: string,
  modelId: string,
  registerSecrets?: (values: string[]) => void,
): Promise<{
  apiKey?: string;
  baseUrl?: string;
  reasoning?: boolean;
  maxTokens?: number;
  contextWindow?: number;
  thinkingLevel?: AgentRunRequest["model"]["thinkingLevel"];
  acceptsImages?: boolean;
  maxImagesPerPrompt?: number;
  oauth?: AgentModelOAuthCredential;
  updateOAuth?: AgentModelOAuthUpdate;
  redact: string[];
}> {
  if (credential) {
    return withModelCredentialLock(credential.secretId, async () => {
      const row = await deps.prisma.secret.findFirst({
        where: { id: credential.secretId, userId, spaceId: null },
      });
      if (!row) return { apiKey: deploymentKeyFor(deps, provider), redact: [] };
      const plaintext = deps.secretStore.load(row.ciphertext, row.id);
      registerSecrets?.(secretValuesToRedact(parseModelSecret(plaintext)));
      const persist = async (next: string) => {
        const stored = await deps.secretStore.put(
          next,
          {
            operationId: "cred",
            traceId: "cred-refresh",
            spaceId,
            userId,
            signal: new AbortController().signal,
          },
          row.id,
        );
        await deps.prisma.secret.update({
          where: { id: row.id },
          data: { ciphertext: stored.ciphertext },
        });
      };
      // Reconnecting swaps the secret. An old resolve must not flag its replacement
      // or change which account is newest for this provider.
      const recordAuth = (authFailedAt: Date | null) =>
        deps.prisma.userModelCredential.updateMany({
          where: {
            id: credential.id,
            userId,
            secretId: row.id,
            ...(authFailedAt ? {} : { authFailedAt: { not: null } }),
          },
          data: { authFailedAt, updatedAt: credential.updatedAt },
        });
      const resolved = await resolveModelAuth(plaintext, credential.provider, { persist }).catch(
        async (error) => {
          await recordAuth(new Date());
          throw error;
        },
      );
      const oauth = resolved.secret.kind === "oauth" ? resolved.secret.credential : undefined;
      if (oauth || credential.authFailedAt) await recordAuth(null);
      const baseUrl =
        resolved.secret.kind === "openai_compatible" ? resolved.secret.baseUrl : undefined;
      const acceptsImages =
        credential.provider === OPENAI_COMPATIBLE_PROVIDER_ID &&
        resolved.secret.kind === "openai_compatible" &&
        (modelIdSupportsImages(resolved.secret.visionModelIds, modelId) ||
          // Legacy secrets have no per-model list, so keep their existing
          // capability scoped to the model saved in the space preference.
          (resolved.secret.visionModelIds === undefined &&
            credential.supportsImages === true &&
            credential.defaultModel?.trim() === modelId.trim()));
      return {
        apiKey: resolved.apiKey,
        baseUrl,
        reasoning:
          resolved.secret.kind === "openai_compatible" ? resolved.secret.reasoning : undefined,
        maxTokens:
          resolved.secret.kind === "openai_compatible" ? resolved.secret.maxTokens : undefined,
        contextWindow:
          resolved.secret.kind === "openai_compatible" ? resolved.secret.contextWindow : undefined,
        thinkingLevel:
          resolved.secret.kind === "openai_compatible" ? resolved.secret.thinkingLevel : undefined,
        acceptsImages,
        maxImagesPerPrompt:
          resolved.secret.kind === "openai_compatible"
            ? resolved.secret.maxImagesPerPrompt
            : undefined,
        oauth,
        updateOAuth: oauth
          ? (((refresh) =>
              withModelCredentialLock(credential.secretId, async () => {
                const currentRow = await deps.prisma.secret.findFirst({
                  where: { id: credential.secretId, userId, spaceId: null },
                });
                const current = currentRow
                  ? parseModelSecret(deps.secretStore.load(currentRow.ciphertext, currentRow.id))
                  : undefined;
                if (current?.kind !== "oauth") {
                  throw new Error("Subscription sign-in was removed. Sign in again.");
                }
                const stored = toOAuthCredential(current.credential);
                const next = await refresh(stored);
                if (!next) return stored;
                await persist(
                  serializeModelSecret({ kind: "oauth", credential: toOAuthCredential(next) }),
                );
                await recordAuth(null);
                return next;
              })) satisfies AgentModelOAuthUpdate)
          : undefined,
        redact: [...secretValuesToRedact(resolved.secret), resolved.apiKey].filter(
          (value): value is string => Boolean(value),
        ),
      };
    });
  }
  return { apiKey: deploymentKeyFor(deps, provider), redact: [] };
}

async function withModelCredentialLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = modelCredentialLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = previous.then(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  modelCredentialLocks.set(key, current);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (modelCredentialLocks.get(key) === current) modelCredentialLocks.delete(key);
  }
}
