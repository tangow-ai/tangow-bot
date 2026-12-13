import { CODEX_HARNESS } from "@tangow/adapter-kit";
import type { HarnessDescriptor } from "@tangow/contracts";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { findModelCredential } from "@tangow/db";
import { createCodexRuntime } from "./codex-runtime.js";
import type { HarnessAdapter } from "./harness-registry.js";
import { resolveModelKey } from "./model-auth.js";
import { listPiCatalog } from "./pi-models.js";

const codexChoices = {
  label: "ChatGPT/Codex",
  auth: "connections",
  /** Codex runs the ChatGPT models Pi lists, read on use so the catalog sees the loaded env. */
  get models() {
    const options = listPiCatalog()
      .filter((entry) => entry.provider === CODEX_CONNECTION_PROVIDER && !entry.placeholder)
      .map(({ id, label }) => ({ id, label }));
    const [defaultModel] = options;
    if (!defaultModel) throw new Error("The model catalog has no ChatGPT models for Codex.");
    return { kind: "managed", defaultModel: defaultModel.id, options } as const;
  },
} satisfies Pick<HarnessDescriptor, "label" | "auth" | "models">;

export const codexHarness = {
  declaration: CODEX_HARNESS,
  choices: codexChoices,
  transport: { kind: "controller", create: createCodexRuntime },
  models: {
    kind: "managed",
    provider: CODEX_CONNECTION_PROVIDER,
    auto: null,
    async access({ prisma, secretStore }, scope, choice) {
      const modelId = choice.model?.modelId ?? codexChoices.models.defaultModel;
      // The same ChatGPT account Pi would pick for this model in this Space.
      const credential = await findModelCredential(
        prisma,
        scope,
        CODEX_CONNECTION_PROVIDER,
        modelId,
      );
      if (!credential) return { error: CODEX_SIGN_IN_REQUIRED };
      // Only the member's own ChatGPT sign-in, refreshed and persisted under its lock. Never a deployment key.
      const resolved = await resolveModelKey(
        { prisma, secretStore },
        scope.userId,
        scope.spaceId,
        credential,
        CODEX_CONNECTION_PROVIDER,
        modelId,
      ).catch(() => null);
      if (!resolved?.oauth || !resolved.apiKey) return { error: CODEX_SIGN_IN_REQUIRED };
      return { apiKey: resolved.apiKey };
    },
    async select(_deps, _scope, choice) {
      if (choice.mode !== "fixed" || !choice.model) return { error: CODEX_SIGN_IN_REQUIRED };
      return { model: choice.model, credential: null };
    },
    prepare({ model }) {
      return {
        provider: model.provider,
        id: model.modelId,
        acceptsImages: true,
        thinkingLevel: null,
      };
    },
  },
} satisfies HarnessAdapter;
