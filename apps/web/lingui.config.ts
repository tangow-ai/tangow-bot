import { defineConfig } from "@lingui/conf";

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "de", "ko", "tr", "hi", "pt-BR", "zh-CN", "es", "ru", "fr"],
  // Untranslated messages render English, not their generated hash id.
  fallbackLocales: { default: "en" },
  catalogs: [
    {
      path: "<rootDir>/src/locales/{locale}/messages",
      // The auth error texts and the onboarding bots' lines are shared with the iPhone.
      include: [
        "src",
        "../../packages/chat-ui/src/external-agents.ts",
        "../../packages/core/src/signup-policy.ts",
        "../../packages/contracts/src/onboarding-bots.ts",
      ],
      exclude: ["**/locales/**", "**/*.test.*", "**/*.d.ts"],
    },
  ],
  compileNamespace: "es",
});
