import { CLAUDE_CODE_HARNESS } from "@tangow/adapter-kit";
import { CLAUDE_AUTO_REQUIRES_DECISION, claudeCodeChoices } from "@tangow/contracts";
import { claudeKey, claudeProfile, SIGN_IN_REQUIRED } from "./claude-code-auth.js";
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
    async access(deps, scope, { mode }) {
      const apiKey = (await claudeKey(deps, scope.userId)) ?? undefined;
      if (!apiKey && !(await claudeProfile(deps.dataDir ?? "./data", scope.userId)))
        return { error: SIGN_IN_REQUIRED };
      if (mode !== "auto") return { apiKey };
      const provider = await deps.decisionProviders
        ?.resolve(scope.spaceId, scope.userId)
        .catch(() => null);
      return provider ? { provider, apiKey } : { error: CLAUDE_AUTO_REQUIRES_DECISION };
    },
    async select(_deps, _scope, choice, classify) {
      if (choice.mode === "fixed") {
        if (!choice.model) return { error: SIGN_IN_REQUIRED };
        return { model: choice.model, thinkingLevel: choice.thinkingLevel, credential: null };
      }
      const classification = await classify();
      if (!classification.category)
        return {
          error:
            "The Decision Model could not choose a Claude model. Try again or choose a model manually.",
        };
      const aliases = { fast: "haiku", everyday: "sonnet", complex: "opus" } as const;
      const model = { provider: "anthropic", modelId: aliases[classification.category] };
      return {
        model,
        // The bot's level applies to whichever alias the Decision Model picks.
        thinkingLevel: choice.thinkingLevel,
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
