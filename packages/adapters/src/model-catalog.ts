import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { registerLocalProvider } from "./pi-local-provider.js";
import { registerOpenAiCompatibleCatalog } from "./pi-openai-compatible-provider.js";

export function piProviderId(provider: string): string {
  return provider === "azure-openai-responses" ? "azure" : provider;
}

let catalogModelsCache: Models | undefined;

function catalogModels(): Models {
  catalogModelsCache ??= registerOpenAiCompatibleCatalog(registerLocalProvider(builtinModels()));
  return catalogModelsCache;
}

export function catalogModel(provider: string, modelId: string): Model<Api> | undefined {
  return catalogModels().getModel(piProviderId(provider), modelId);
}

/**
 * Context window declared by the catalog. Undefined for a model outside it, which leaves callers
 * on their own fallback rather than inventing a size.
 */
export function catalogContextWindow(provider: string, modelId: string): number | undefined {
  return catalogModel(provider, modelId)?.contextWindow;
}
