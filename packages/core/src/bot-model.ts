import type {
  Bot,
  Me,
  ModelCatalogEntry,
  ModelCategoryAssignment,
  ModelCredential,
  ThinkingLevel,
} from "@tangow/contracts";
import { CLAUDE_CODE_PROVIDER, ClaudeCodeModelSchema } from "@tangow/contracts";

/** A model a bot can run, keyed `provider::modelId` so one picker value names both. */
export type ModelOption = { key: string; provider: string; modelId: string; label: string };

/** What a bot's model choice is read against: the connections, the catalog and the space default. */
export type ModelCatalog = {
  routing?: { auto: boolean; categories: ModelCategoryAssignment[] };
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
): string | undefined {
  if (!provider) return undefined;
  if (provider === CLAUDE_CODE_PROVIDER)
    return `Claude Code · ${modelId.charAt(0).toUpperCase()}${modelId.slice(1)}`;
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

/** Also covers Claude IDs exposed through gateways such as OpenRouter and Bedrock. */
export function isClaudeModel(provider: string, modelId: string) {
  return (
    provider === CLAUDE_CODE_PROVIDER ||
    provider === "anthropic" ||
    /(^|[.:/_-])claude(?:$|[.:/_-])/i.test(modelId)
  );
}

export const harnessOptions = [
  { value: "pi-native", label: "Pi" },
  { value: "claude-code", label: "Claude Code" },
] as const;

export function agentModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
  provider: string | null | undefined,
  autoLabel: string,
): ModelOption[] {
  if (provider === CLAUDE_CODE_PROVIDER) {
    return ClaudeCodeModelSchema.options.map((modelId) => ({
      key: modelOptionKey(provider, modelId),
      provider,
      modelId,
      label: modelId === "auto" ? autoLabel : modelId.charAt(0).toUpperCase() + modelId.slice(1),
    }));
  }
  return connectedModelOptions(credentials, catalog).filter(
    (option) => !isClaudeModel(option.provider, option.modelId),
  );
}

/** The harness picker writes one complete model selection, just like the model picker. */
export function botHarnessOptions(catalog: ModelCatalog, key: string, defaultLabel: string) {
  const selected = parseModelOptionKey(key);
  const pi = agentModelOptions(catalog.credentials, catalog.catalog, null, "");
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
  const claude = selected?.provider === CLAUDE_CODE_PROVIDER;
  const selectedPi = selected && !claude ? key : piKey;
  return [
    { value: "", label: defaultLabel },
    ...(selectedPi ? [{ value: selectedPi, label: "Pi" }] : []),
    { value: claude ? key : modelOptionKey(CLAUDE_CODE_PROVIDER, "sonnet"), label: "Claude Code" },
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
    ? `${labels.default} (${catalogLabel(catalog.catalog, me.defaultProvider, me.defaultModel) ?? me.defaultModel})`
    : labels.default;
}
