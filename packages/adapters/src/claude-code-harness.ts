import { CLAUDE_CODE_HARNESS } from "@tangow/adapter-kit";
import { CLAUDE_AUTO_REQUIRES_DECISION, claudeCodeChoices } from "@tangow/contracts";
import { claudeProfile, SIGN_IN_REQUIRED } from "./claude-code-auth.js";
import { createClaudeCodeRuntime } from "./claude-code-runtime.js";
import type { HarnessAdapter } from "./harness-registry.js";

export const claudeCodeHarness = {
  declaration: CLAUDE_CODE_HARNESS,
  choices: claudeCodeChoices,
  transport: { kind: "controller", create: createClaudeCodeRuntime },
  models: {
    kind: "managed",
    provider: "anthropic",
    auto: { requiresDecision: CLAUDE_AUTO_REQUIRES_DECISION },
    async access(deps, scope, auto) {
      if (!(await claudeProfile(deps.dataDir ?? "./data", scope.userId)))
        return { error: SIGN_IN_REQUIRED };
      if (!auto) return {};
      const provider = await deps.decisionProviders
        ?.resolve(scope.spaceId, scope.userId)
        .catch(() => null);
      return provider ? { provider } : { error: CLAUDE_AUTO_REQUIRES_DECISION };
    },
    async select(deps, scope, choice, classify) {
      if (choice.mode === "fixed") {
        if (!choice.model) return { error: SIGN_IN_REQUIRED };
        return { model: choice.model, credential: null };
      }
      const access = await this.access(deps, scope, true);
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
