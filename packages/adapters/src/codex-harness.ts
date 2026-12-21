import { CODEX_HARNESS } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { findModelCredential } from "@tangow/db";
import { codexChoices } from "./codex-choices.js";
import { createCodexRuntime } from "./codex-runtime.js";
import type { HarnessAdapter } from "./harness-registry.js";
import { resolveModelKey } from "./model-auth.js";

export const codexHarness = {
  declaration: CODEX_HARNESS,
  choices: codexChoices,
  transport: { kind: "controller", create: (_dataDir, trace) => createCodexRuntime(trace) },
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
      return { model: choice.model, thinkingLevel: choice.thinkingLevel, credential: null };
    },
    prepare({ model, thinkingLevel }) {
      return {
        provider: model.provider,
        id: model.modelId,
        acceptsImages: true,
        thinkingLevel: thinkingLevel ?? null,
      };
    },
  },
} satisfies HarnessAdapter;
