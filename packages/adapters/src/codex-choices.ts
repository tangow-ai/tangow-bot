import type { HarnessDescriptor } from "@tangow/contracts";
import { CODEX_CONNECTION_PROVIDER } from "@tangow/contracts";
import { listPiCatalog } from "./pi-models.js";

/** Codex runs the same ChatGPT models Pi lists for the connection, so Pi's catalog stays the source. */
const options = listPiCatalog()
  .filter((entry) => entry.provider === CODEX_CONNECTION_PROVIDER && !entry.placeholder)
  .map(({ id, label }) => ({ id, label }));
const [defaultModel] = options;
if (!defaultModel) throw new Error("The model catalog has no ChatGPT models for Codex.");

export const codexChoices = {
  label: "ChatGPT/Codex",
  auth: "connections",
  models: {
    kind: "managed",
    defaultModel: defaultModel.id,
    options,
    thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
  },
} satisfies Pick<HarnessDescriptor, "label" | "auth" | "models">;
