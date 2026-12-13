import type { ModelCatalogEntry, SpaceDecisionConfig } from "@tangow/contracts";
import { t } from "./i18n";

export function decisionModelValue(
  config: SpaceDecisionConfig | null,
  catalog: readonly ModelCatalogEntry[],
): string {
  if (!config) return t("Not set up");
  const model = config.settings.modelId?.trim() || config.settings.model?.trim();
  if (model) return model;
  return (
    catalog.find((entry) => entry.provider === config.provider)?.providerName ?? config.provider
  );
}
