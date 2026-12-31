import { CODEX_HARNESS } from "@tangow/adapter-kit";
import { CODEX_CONNECTION_PROVIDER, CODEX_SIGN_IN_REQUIRED } from "@tangow/contracts";
import { codexChoices } from "./codex-choices.js";
import { createCodexRuntime } from "./codex-runtime.js";
import type { HarnessAdapter } from "./harness-registry.js";
import { subscriptionToken } from "./model-auth.js";

export const codexHarness = {
  declaration: CODEX_HARNESS,
  choices: codexChoices,
  transport: { kind: "controller", create: (_dataDir, trace) => createCodexRuntime(trace) },
  models: {
    kind: "managed",
    provider: CODEX_CONNECTION_PROVIDER,
    auto: null,
    async access(deps, scope, choice) {
      const modelId = choice.model?.modelId ?? codexChoices.models.defaultModel;
      // The same ChatGPT account Pi would pick for this model in this Space.
      const apiKey = await subscriptionToken(deps, scope, CODEX_CONNECTION_PROVIDER, modelId);
      return apiKey ? { apiKey } : { error: CODEX_SIGN_IN_REQUIRED };
    },
    async select(_deps, _scope, choice) {
      if (choice.mode !== "fixed" || !choice.model) return { error: CODEX_SIGN_IN_REQUIRED };
      return { model: choice.model, thinkingLevel: choice.thinkingLevel, credential: null };
    },
    prepare({ model, thinkingLevel }) {
      return {
        provider: model.provider,
        id: model.modelId,
        thinkingLevel: thinkingLevel ?? null,
      };
    },
  },
} satisfies HarnessAdapter;
