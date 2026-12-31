import type {
  Bot,
  Me,
  ModelCatalogEntry,
  ModelCredential,
  ModelRouting,
  ThinkingLevel,
} from "@tangow/contracts";
import {
  AgentHarnessSchema,
  CLAUDE_CODE_PROVIDER,
  CODEX_CONNECTION_PROVIDER,
  CODEX_PROVIDER,
  claudeCodeChoices,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@tangow/contracts";
import { hasAnthropicKey, providerConnection } from "./model-providers.js";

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
  me: Pick<Me, "defaultProvider" | "defaultModel" | "memoryModel" | "nightModel"> | null;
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

function harnessDescriptors(routing?: ModelRouting) {
  // Older servers omit the catalog, but their saved Claude choices still need labels.
  return routing?.harnesses ?? [{ ...claudeCodeChoices, id: "claude-code" }];
}

function piOptions({ credentials, catalog, routing }: ModelCatalog) {
  return connectedModelOptions(credentials, catalog).filter((option) =>
    isPiProvider(option.provider, routing),
  );
}

type ModelChoice = { value: string; group: string; label: string };

/** A bot inherits, or pins a complete provider/model pair from a connected account. */
export function modelChoiceGroups(
  catalog: ModelCatalog,
  signedIn: boolean | undefined,
  saved = "",
  labels = { default: "Default", auto: "Auto", unavailable: "Unavailable" },
): ModelChoice[] {
  const choices = connectedChoices(catalog, signedIn, labels.auto, piOptions(catalog));
  choices.unshift({ value: "", group: "", label: defaultModelLabel(catalog, labels) });
  if (saved && !choices.some((choice) => choice.value === saved)) {
    const label = unavailableModelLabel(catalog, saved, signedIn, labels.unavailable);
    choices.splice(1, 0, { value: saved, group: "", label });
  }
  return choices;
}

function unavailableModelLabel(
  catalog: ModelCatalog,
  saved: string,
  signedIn: boolean | undefined,
  unavailable: string,
) {
  const pair = parseModelOptionKey(saved);
  const label =
    (pair && catalogLabel(catalog.catalog, pair.provider, pair.modelId, catalog.routing)) ??
    pair?.modelId ??
    saved;
  return signedIn === undefined ? label : `${label} · ${unavailable}`;
}

/** The space itself cannot inherit. Its Auto routes only among connected Pi models. */
export function spaceModelChoices(catalog: ModelCatalog, signedIn: boolean, autoLabel: string) {
  const { routing, me } = catalog;
  const categoryOptions = piOptions(catalog);
  const options = connectedChoices(catalog, signedIn, autoLabel, categoryOptions);
  options.unshift({ value: "auto", group: "", label: autoLabel });
  const value = routing?.auto
    ? "auto"
    : me?.defaultProvider && me.defaultModel
      ? modelOptionKey(me.defaultProvider, me.defaultModel)
      : "";
  const selected = options.find((option) => option.value === value);
  let label = selected?.label;
  if (selected?.group && me?.defaultModel === "auto") {
    // Keep the two Auto modes distinct even with the picker closed.
    label = `${selected.group} · ${selected.label}`;
  } else if (!selected && me?.defaultModel) {
    // A disconnected default remains visible without becoming a selectable option.
    label =
      catalogLabel(catalog.catalog, me.defaultProvider, me.defaultModel, routing) ??
      me.defaultModel;
  }
  return { value, label, options, categoryOptions };
}

/** Recall pins one model, never a routing mode. Keep a stale pick visible only on the row. */
export function memoryModelChoices(
  catalog: ModelCatalog,
  signedIn: boolean | undefined,
  labels: { own: string; unavailable: string },
  field: "memoryModel" | "nightModel" = "memoryModel",
) {
  const saved = catalog.me?.[field];
  if (saved === undefined) return null;
  const credentials = catalog.credentials
    .filter((credential) => !credential.needsReconnect)
    .map((credential) =>
      credential.provider === OPENAI_COMPATIBLE_PROVIDER_ID
        ? credential
        : { ...credential, modelId: undefined },
    );
  const available = { ...catalog, credentials };
  const options = connectedChoices(available, signedIn, null, piOptions(available));
  if (field === "memoryModel" && !saved && !options.length) return null;
  options.unshift({ value: "", group: "", label: labels.own });
  const value = saved ? modelOptionKey(saved.provider, saved.modelId) : "";
  const selected = options.find((option) => option.value === value);
  const label =
    selected?.label ?? unavailableModelLabel(catalog, value, signedIn, labels.unavailable);
  return { value, label, options };
}

function connectedChoices(
  catalog: ModelCatalog,
  signedIn: boolean | undefined,
  autoLabel: string | null,
  connected: ModelOption[],
): ModelChoice[] {
  const choices: ModelChoice[] = [];
  const harnesses = catalog.routing?.harnesses ?? [];
  for (const { id, label: group, models, auto } of harnesses) {
    if (models.kind !== "managed" || !managedVisible(id, catalog.credentials, signedIn)) continue;
    if (autoLabel && auto === "available") {
      choices.push({ value: modelOptionKey(id, "auto"), group, label: autoLabel });
    }
    for (const model of models.options) {
      choices.push({ value: modelOptionKey(id, model.id), group, label: model.label });
    }
  }
  // A server with the Codex harness runs ChatGPT models there, so they are not offered twice.
  const codex = harnesses.some((harness) => harness.id === CODEX_PROVIDER);
  for (const { key, provider, group, name: label } of connected) {
    if (codex && provider === CODEX_CONNECTION_PROVIDER) continue;
    choices.push({ value: key, group, label });
  }
  return choices;
}

/** Codex needs the member's ChatGPT connection. Claude needs its CLI sign-in or an Anthropic key. */
function managedVisible(id: string, credentials: ModelCredential[], signedIn: boolean | undefined) {
  if (id === CODEX_PROVIDER)
    return credentials.some((credential) => credential.provider === CODEX_CONNECTION_PROVIDER);
  return Boolean(signedIn) || (id === CLAUDE_CODE_PROVIDER && hasAnthropicKey(credentials));
}

/**
 * The account a model needs. `name` is what a person signs in to (Claude, ChatGPT or the
 * provider's brand); null for a custom endpoint, which has no name until it is connected.
 * `reconnect` when the account is there but no longer signs in.
 */
export type MissingModelAccount = {
  provider: string;
  name: string | null;
  reason: "missing" | "reconnect";
};

/**
 * The account to connect or reconnect for a pinned model or a fixed space default.
 * `claudeExpired`: a Claude sign-in made here no longer works.
 */
export function missingModelAccount(
  { catalog, credentials, me, routing }: ModelCatalog,
  signedIn: boolean | undefined,
  modelKey: string,
  claudeExpired = false,
): MissingModelAccount | null {
  if (!modelKey && routing?.auto) return null;
  const model = modelKey
    ? parseModelOptionKey(modelKey)
    : { provider: me?.defaultProvider, modelId: me?.defaultModel };
  if (!model?.provider || !model.modelId) return null;

  const id = model.provider;
  if (id === CLAUDE_CODE_PROVIDER) {
    const key = hasAnthropicKey(credentials)
      ? providerConnection(credentials, "anthropic")
      : "missing";
    // A working key or sign-in settles it; until the sign-in is known, nothing else does.
    if (signedIn || key === null || signedIn === undefined) return null;
    if (claudeExpired) return { provider: id, name: "Claude", reason: "reconnect" };
    if (key === "reconnect") return { provider: "anthropic", name: "Claude", reason: "reconnect" };
    return { provider: id, name: "Claude", reason: "missing" };
  }
  if (id === CODEX_PROVIDER) {
    const reason = providerConnection(credentials, CODEX_CONNECTION_PROVIDER);
    return reason && { provider: CODEX_CONNECTION_PROVIDER, name: "ChatGPT", reason };
  }
  if (!isPiProvider(id, routing)) return null;
  const reason = providerConnection(credentials, id);
  if (!reason) return null;
  const name =
    id === OPENAI_COMPATIBLE_PROVIDER_ID
      ? null
      : (catalog.find((item) => item.provider === id)?.providerName ?? null);
  return { provider: id, name, reason };
}

/** The thinking levels the model a bot would run offers, and the level it uses by default. */
export function thinkingChoices(
  { credentials, catalog, me, routing }: ModelCatalog,
  modelKey: string,
): { levels: ThinkingLevel[]; fallback: ThinkingLevel | null } {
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
  // A managed harness offers the same levels for every model it runs, Auto included.
  const harness = routing?.harnesses?.find((item) => item.id === provider)?.models;
  const offered =
    harness?.kind === "managed"
      ? (harness.thinkingLevels ?? [])
      : (credential?.thinkingLevels ?? entry?.thinkingLevels ?? []);
  const levels = offered.filter((level) => level !== "off");
  // A harness whose default depends on the model declares none, so the UI names no level.
  const fallback =
    harness?.kind === "managed"
      ? (harness.defaultThinkingLevel ?? null)
      : (credential?.thinkingLevel ?? "medium");
  return { levels, fallback };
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
