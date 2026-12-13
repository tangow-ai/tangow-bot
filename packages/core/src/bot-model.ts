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
export type ModelOption = {
  key: string;
  provider: string;
  modelId: string;
  group: string;
  name: string;
  label: string;
};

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
    const candidates =
      credential.modelId && !credentialInCatalog
        ? [{ group: credential.label, name: credential.modelId, modelId: credential.modelId }]
        : providerModels.map((entry) => ({
            group: entry.providerName ?? entry.provider,
            name: entry.label,
            modelId: entry.id,
          }));
    for (const { group, name, modelId } of candidates) {
      const provider = credential.provider;
      const key = modelOptionKey(provider, modelId);
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({ key, provider, modelId, group, name, label: `${group} · ${name}` });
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

/** The space Models page still edits the harness independently. */
export function harnessChoices(catalog: ModelCatalog, autoLabel: string) {
  const harnesses = harnessDescriptors(catalog.routing);
  const selected = catalog.routing?.harness ?? catalog.me?.defaultProvider;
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

type ModelChoice = { value: string; group: string; label: string };

/** A bot inherits, or pins a complete provider/model pair from a connected account. */
export function modelChoiceGroups(
  catalog: ModelCatalog,
  signedIn: boolean | undefined,
  saved = "",
  labels = { default: "Default", auto: "Auto", unavailable: "Unavailable" },
): ModelChoice[] {
  const choices: ModelChoice[] = [
    { value: "", group: "", label: defaultModelLabel(catalog, labels) },
  ];
  for (const { id, label: group, models, auto } of catalog.routing?.harnesses ?? []) {
    if (models.kind !== "managed" || !signedIn) continue;
    if (auto === "available") {
      choices.push({ value: modelOptionKey(id, "auto"), group, label: labels.auto });
    }
    for (const model of models.options) {
      choices.push({ value: modelOptionKey(id, model.id), group, label: model.label });
    }
  }
  for (const { key, group, name: label } of piOptions(catalog)) {
    choices.push({ value: key, group, label });
  }
  if (saved && !choices.some((choice) => choice.value === saved)) {
    const id = parseModelOptionKey(saved)?.modelId ?? saved;
    const label = signedIn === undefined ? id : `${id} · ${labels.unavailable}`;
    choices.splice(1, 0, { value: saved, group: "", label });
  }
  return choices;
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
  if (
    catalog.routing?.auto ||
    (catalog.me?.defaultModel === "auto" &&
      harnessDescriptors(catalog.routing).some(
        (item) => item.id === catalog.me?.defaultProvider && item.models.kind === "managed",
      ))
  ) {
    return `${labels.default} · ${labels.auto}`;
  }
  const me = catalog.me;
  return me?.defaultModel
    ? `${labels.default} · ${catalogLabel(catalog.catalog, me.defaultProvider, me.defaultModel, catalog.routing) ?? me.defaultModel}`
    : labels.default;
}
