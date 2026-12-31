import type { ModelCatalogEntry, ModelCredential } from "@tangow/contracts";
import { claudeCodeChoices, OPENAI_COMPATIBLE_PROVIDER_ID } from "@tangow/contracts";

export function connectedFirst<T extends { id: string }>(
  entries: readonly T[],
  credentials: readonly { provider: string }[],
) {
  const connected = new Set(credentials.map((credential) => credential.provider));
  return entries
    .map((entry) => ({ ...entry, connected: connected.has(entry.id) }))
    .sort((a, b) => Number(b.connected) - Number(a.connected));
}

/** Leaves out voice providers that cannot read text aloud, and their keys. */
export function speakingVoices<
  E extends { id: string; synthesize?: boolean },
  C extends { provider: string },
>(catalog: readonly E[], credentials: readonly C[]) {
  const mute = new Set(catalog.filter((entry) => entry.synthesize === false).map(({ id }) => id));
  return {
    catalog: catalog.filter(({ id }) => !mute.has(id)),
    credentials: credentials.filter(({ provider }) => !mute.has(provider)),
  };
}

/** `missing` with no connection to `provider`; `reconnect` when every one no longer signs in. */
export function providerConnection(credentials: readonly ModelCredential[], provider: string) {
  const own = credentials.filter((item) => item.provider === provider);
  if (!own.length) return "missing" as const;
  return own.every((item) => item.needsReconnect) ? ("reconnect" as const) : null;
}

export function hasAnthropicKey(credentials: readonly ModelCredential[]) {
  return credentials.some((item) => item.provider === "anthropic" && item.hasKey);
}

/** Only Connections needs a key form. Claude models come from the managed harness. */
export function anthropicKeyConnection(
  credentials: readonly ModelCredential[],
  name: string,
  billing: string,
) {
  const provider = "anthropic";
  const entry: ModelCatalogEntry = {
    provider,
    providerName: "Anthropic",
    id: claudeCodeChoices.models.defaultModel,
    label: claudeCodeChoices.label,
    auth: "api-key",
    billing,
  };
  return {
    id: provider,
    name,
    entries: [entry],
    connected: hasAnthropicKey(credentials),
    needsReconnect: providerConnection(credentials, provider) === "reconnect",
  };
}

export function modelProviderGroups(
  catalog: readonly ModelCatalogEntry[],
  credentials: readonly ModelCredential[],
) {
  const grouped = new Map<string, ModelCatalogEntry[]>();
  for (const entry of catalog) {
    const entries = grouped.get(entry.provider) ?? [];
    entries.push(entry);
    grouped.set(entry.provider, entries);
  }
  return connectedFirst(
    [...grouped].map(([id, entries]) => ({
      id,
      name: entries[0]?.providerName ?? id,
      entries,
      needsReconnect: providerConnection(credentials, id) === "reconnect",
    })),
    credentials,
  );
}

/** Reconnecting should reuse the space's choice. A custom server has no catalog fallback. */
export function providerModelId(
  catalog: readonly ModelCatalogEntry[],
  provider: string,
  savedId?: string | null,
): string {
  if (provider === OPENAI_COMPATIBLE_PROVIDER_ID) return savedId ?? "";
  const entries = catalog.filter((entry) => entry.provider === provider);
  return entries.find((entry) => entry.id === savedId)?.id ?? entries[0]?.id ?? "";
}

/** Models lists only the saved server ID. A new ID can be used without editing the shared connection. */
export function canSwitchServerModel(credential: ModelCredential | undefined, modelId: string) {
  const id = modelId.trim();
  return (
    credential?.provider === OPENAI_COMPATIBLE_PROVIDER_ID && id !== "" && id !== credential.modelId
  );
}

export const POPULAR_MODEL_PROVIDER_IDS = [
  "openrouter",
  "openai-codex",
  "anthropic",
  "openai",
  "google",
  "vercel-ai-gateway",
] as const;

const DEFAULT_PROVIDER_COUNT = POPULAR_MODEL_PROVIDER_IDS.length;
const POPULAR_MODEL_PROVIDER_ID_SET = new Set<string>(POPULAR_MODEL_PROVIDER_IDS);

/** Keep provider selection short while ensuring a deployment's current default is never hidden. */
export function featuredModelProviders(
  providers: readonly ModelCatalogEntry[],
  selectedProvider: string,
): ModelCatalogEntry[] {
  const byId = new Map(providers.map((entry) => [entry.provider, entry]));
  const ordered = [
    ...POPULAR_MODEL_PROVIDER_IDS.map((id) => byId.get(id)).filter(
      (entry): entry is ModelCatalogEntry => entry !== undefined,
    ),
    ...providers.filter((entry) => !POPULAR_MODEL_PROVIDER_ID_SET.has(entry.provider)),
  ];
  const featured = ordered.slice(0, DEFAULT_PROVIDER_COUNT);
  const selected = byId.get(selectedProvider);

  if (!selected || featured.some((entry) => entry.provider === selectedProvider)) return featured;
  return [...featured.slice(0, DEFAULT_PROVIDER_COUNT - 1), selected];
}

/** Return the active choice separately when it is not one of the search results. */
export function selectedProviderOutsideSearchResults(
  filteredProviders: readonly ModelCatalogEntry[],
  allProviders: readonly ModelCatalogEntry[],
  selectedProvider: string,
): ModelCatalogEntry | undefined {
  if (filteredProviders.some((entry) => entry.provider === selectedProvider)) {
    return undefined;
  }
  return allProviders.find((entry) => entry.provider === selectedProvider);
}
