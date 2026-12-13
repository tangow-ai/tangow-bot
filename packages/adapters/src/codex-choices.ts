import type { HarnessDescriptor, ThinkingLevel } from "@tangow/contracts";
import { CODEX_CONNECTION_PROVIDER } from "@tangow/contracts";
import { listPiCatalog } from "./pi-models.js";

export const codexChoices = {
  label: "ChatGPT/Codex",
  auth: "connections",
  /** Codex runs the ChatGPT models Pi lists, read on use so the catalog sees the loaded env. */
  get models() {
    const options = listPiCatalog()
      .filter((entry) => entry.provider === CODEX_CONNECTION_PROVIDER && !entry.placeholder)
      .map(({ id, label }) => ({ id, label }));
    const [defaultModel] = options;
    if (!defaultModel) throw new Error("The model catalog has no ChatGPT models for Codex.");
    return {
      kind: "managed",
      defaultModel: defaultModel.id,
      options,
      thinkingLevels: ["low", "medium", "high", "xhigh", "max"] as ThinkingLevel[],
    } as const;
  },
} satisfies Pick<HarnessDescriptor, "label" | "auth" | "models">;
