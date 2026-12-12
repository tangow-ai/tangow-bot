import type {
  Bot,
  HarnessDescriptor,
  Me,
  ModelCatalogEntry,
  ModelCredential,
  ModelRouting,
  ThinkingLevel,
} from "@tangow/contracts";
import { AgentHarnessSchema, claudeCodeChoices, piChoices } from "@tangow/contracts";

/** A model a bot can run, keyed `provider::modelId` so one picker value names both. */
export type ModelOption = { key: string; provider: string; modelId: string; label: string };

/** What a bot's model choice is read against: the connections, the catalog and the space default. */
export type ModelCatalog = {
  routing?: ModelRouting;
  credentials: ModelCredential[];
  catalog: ModelCatalogEntry[];
  me: Pick<Me, "defaultProvider" | "defaultModel"> | null;
};

function modelOptionKey(provider: string, modelId: string): string {
  return `${provider}::${modelId}`;
}

export function parseModelOptionKey(key: string): { provider: string; modelId: string } | null {
  const separator = key.indexOf("::");
  if (separator <= 0) return null;
  return { provider: key.slice(0, separator), modelId: key.slice(separator + 2) };
}

/** `""` when the bot follows the space default. */
export function botModelKey(bot: Pick<Bot, "modelProvider" | "modelId">): string {
  return bot.modelProvider && bot.modelId ? modelOptionKey(bot.modelProvider, bot.modelId) : "";
}

export function catalogLabel(
  catalog: ModelCatalogEntry[],
  provider: string | null | undefined,
  modelId: string,
  routing?: ModelRouting,
): string | undefined {
  if (!provider) return undefined;
  const harness = harnessDescriptors(routing).find((item) => item.id === provider);
  if (harness?.models.kind === "managed") {
    const label = harness.models.options.find((item) => item.id === modelId)?.label;
    return `${harness.label} · ${label ?? (modelId === "auto" ? "Auto" : modelId)}`;
  }
  return catalog.find((entry) => entry.provider === provider && entry.id === modelId)?.label;
}

/** Every model a connection can run: a catalog provider expands to its models, a free-form one stays one pair. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ModelOption[] {
  const options: ModelOption[] = [];
  const seen = new Set<string>();
  for (const credential of credentials) {
    const providerModels = catalog.filter(
      (entry) => entry.provider === credential.provider && !entry.placeholder,
    );
    const credentialInCatalog = Boolean(
      credential.modelId && providerModels.some((entry) => entry.id === credential.modelId),
    );
    const candidates: ModelOption[] =
      credential.modelId && !credentialInCatalog
        ? [
            {
              key: modelOptionKey(credential.provider, credential.modelId),
              provider: credential.provider,
              modelId: credential.modelId,
              label: `${credential.label} · ${credential.modelId}`,
            },
          ]
        : providerModels.map((entry) => ({
            key: modelOptionKey(entry.provider, entry.id),
            provider: entry.provider,
            modelId: entry.id,
            label: `${entry.providerName ?? entry.provider} · ${entry.label}`,
          }));
    for (const option of candidates) {
      if (seen.has(option.key)) continue;
      seen.add(option.key);
      options.push(option);
    }
  }
  return options;
}

const harnessIds = new Set<string>(AgentHarnessSchema.options);

/** Claude through a third party stays on Pi with that provider's credentials. */
export function isPiProvider(provider: string, routing?: ModelRouting) {
  return (
    provider !== "anthropic" &&
    !harnessIds.has(provider) &&
    !routing?.harnesses?.some((harness) => harness.id === provider)
  );
}

function harnessDescriptors(routing?: ModelRouting): HarnessDescriptor[] {
  return (
    routing?.harnesses ?? [
      { ...piChoices, id: "pi-native", capabilities: [], auto: "available", usedByBot: false },
      {
        ...claudeCodeChoices,
        id: "claude-code",
        capabilities: [],
        auto: routing?.claudeAutoAvailable ? "available" : "requires-decision",
        // Older servers cannot report owned overrides. Keep their sign-in reachable.
        usedByBot: Boolean(routing),
      },
    ]
  );
}

function piOptions({ credentials, catalog, routing }: ModelCatalog) {
  return connectedModelOptions(credentials, catalog).filter((option) =>
    isPiProvider(option.provider, routing),
  );
}

/** The empty bot key inherits the member's harness. A managed ID is its wire provider. */
export function harnessChoices(catalog: ModelCatalog, modelKey: string, autoLabel: string) {
  const harnesses = harnessDescriptors(catalog.routing);
  const marker = parseModelOptionKey(modelKey)?.provider;
  const selected = marker ?? catalog.routing?.harness ?? catalog.me?.defaultProvider;
  const active =
    harnesses.find((item) => item.id === selected) ??
    harnesses.find((item) => item.models.kind === "connected");
  if (!active) throw new Error("Missing default harness");
  const managed = active.models.kind === "managed";
  const options =
    active.models.kind === "connected"
      ? piOptions(catalog)
      : [
          ...(active.auto === "unsupported" ? [] : [{ id: "auto", label: autoLabel }]),
          ...active.models.options,
        ].map(({ id, label }) => ({
          key: modelOptionKey(active.id, id),
          provider: active.id,
          modelId: id,
          label,
        }));
  return {
    active,
    managed,
    options,
    harnesses: harnesses.map(({ id, label }) => ({ value: id, label })),
    autoUnavailable: active.auto === "requires-decision",
    showClaudeLogin: harnesses.some(
      (item) => item.auth === "claude-cli" && (item === active || item.usedByBot),
    ),
    // Returning to Pi restores the last provider preference without rewriting it.
    defaultFor(id: string) {
      const item = harnesses.find((entry) => entry.id === id);
      return item?.models.kind === "managed"
        ? { provider: item.id, modelId: item.models.defaultModel }
        : null;
    },
  };
}

/** A bot override always stores a complete model. Without a Pi connection it can still inherit. */
export function botHarnessOptions(catalog: ModelCatalog, key: string, defaultLabel: string) {
  const selected = parseModelOptionKey(key);
  const pi = piOptions(catalog);
  const previous = catalog.credentials.find((entry) => entry.isDefault);
  const piKey =
    pi.find(
      (option) =>
        option.provider === catalog.me?.defaultProvider &&
        option.modelId === catalog.me?.defaultModel,
    )?.key ??
    pi.find(
      (option) => option.provider === previous?.provider && option.modelId === previous.modelId,
    )?.key ??
    pi[0]?.key;
  return [
    { value: "", label: defaultLabel },
    ...harnessDescriptors(catalog.routing).flatMap(({ id, label, models }) => {
      const value =
        models.kind === "managed"
          ? selected?.provider === id
            ? key
            : modelOptionKey(id, models.defaultModel)
          : selected && isPiProvider(selected.provider, catalog.routing)
            ? key
            : piKey;
      return value ? [{ value, label }] : [];
    }),
  ];
}

/** The thinking levels the model a bot would run offers, and the level it uses by default. */
export function thinkingChoices(
  { credentials, catalog, me }: ModelCatalog,
  modelKey: string,
): { levels: ThinkingLevel[]; fallback: ThinkingLevel } {
  const selected = modelKey ? parseModelOptionKey(modelKey) : null;
  const provider = selected ? selected.provider : (me?.defaultProvider ?? null);
  const modelId = selected ? selected.modelId : (me?.defaultModel ?? null);
  const entry =
    provider && modelId
      ? catalog.find((item) => item.provider === provider && item.id === modelId)
      : undefined;
  const credential = credentials.find(
    (item) => item.provider === provider && item.modelId === modelId,
  );
  const levels = (credential?.thinkingLevels ?? entry?.thinkingLevels ?? []).filter(
    (level) => level !== "off",
  );
  return { levels, fallback: credential?.thinkingLevel ?? "medium" };
}

export function defaultModelLabel(
  catalog: ModelCatalog,
  labels: { default: string; auto: string },
): string {
  if (catalog.routing?.auto) return `${labels.default} (${labels.auto})`;
  const me = catalog.me;
  return me?.defaultModel
    ? `${labels.default} (${catalogLabel(catalog.catalog, me.defaultProvider, me.defaultModel, catalog.routing) ?? me.defaultModel})`
    : labels.default;
}
