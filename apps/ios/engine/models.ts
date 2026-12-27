import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, ModelCategory, ThinkingLevel } from "@tangow/contracts";
import {
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_TOKENS,
  MAX_MODEL_CONTEXT_WINDOW,
  MAX_MODEL_MAX_TOKENS,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  openAiCompatibleConnectReady,
  parseModelContextWindow,
  parseModelMaxImagesPerPrompt,
  parseModelMaxTokens,
} from "@tangow/contracts";
import type { UsageDimension } from "@tangow/core";
import {
  anthropicKeyConnection,
  featuredModelProviders,
  isPiProvider,
  memoryModelChoices,
  missingModelAccount,
  modelChoiceGroups,
  modelProviderGroups,
  parseModelOptionKey,
  pivotUsage,
  providerModelId,
  spaceModelChoices,
  thinkingChoices,
  usageAverage,
  usageDimensions,
} from "@tangow/core";
import { decisionModelValue } from "expo-decision";
import { thinkingLevelLabel } from "expo-thinking";
import { t } from "./text.js";
import { unwrap, wire } from "./wire.js";

type Input = InferContractRouterInputs<typeof appContract>;
type Out = InferContractRouterOutputs<typeof appContract>;
type Fields = Record<string, string>;
function level(value: ThinkingLevel) {
  return { value, label: thinkingLevelLabel(value) };
}
export function models(raw: Fields) {
  const me = unwrap<Out["me"]>(raw.me!);
  const catalog = unwrap<Out["models"]["list"]>(raw["models/list"]!);
  const credentials = unwrap<Out["models"]["credentials"]>(raw["models/credentials"]!);
  const routing = unwrap<Out["models"]["routing"]>(raw["models/routing"]!);
  const auth = unwrap<Out["models"]["harnessAuth"]>(raw["models/harnessAuth"] ?? '{"json":null}');
  const signedIn = auth?.status === "connected";
  const data = { me, catalog, credentials, routing };
  const choices = spaceModelChoices(data, signedIn, t("Auto"));
  const spaces = raw["spaces/list"] ? unwrap<Out["spaces"]["list"]>(raw["spaces/list"]) : undefined;
  const owner = spaces?.spaces.some((s) => s.id === spaces.current.id && s.canRename);
  const decision =
    owner && raw["decision/providerConfig"]
      ? decisionModelValue(unwrap(raw["decision/providerConfig"]), catalog)
      : undefined;
  const groups = modelProviderGroups(catalog, credentials);
  const featured = new Set(
    featuredModelProviders(
      groups.map((g) => g.entries[0]!),
      me.defaultProvider ?? "",
    ).map((e) => e.provider),
  );
  const anthropic = anthropicKeyConnection(
    credentials,
    t("Anthropic API key"),
    t("Billed to your Anthropic account."),
  );
  const providers = [anthropic, ...groups.filter((g) => g.id !== anthropic.id)].map((g) => {
    const c = credentials.find((c) => c.provider === g.id);
    const custom = g.id === OPENAI_COMPATIBLE_PROVIDER_ID;
    return {
      id: g.id,
      name: g.name,
      connected: g.connected,
      reconnect: g.needsReconnect,
      custom,
      featured: g === anthropic || g.connected || featured.has(g.id),
      entries: g.entries.map((e) => ({
        value: e.id,
        label: e.label,
        billing: e.billing,
        key: e.auth !== "oauth",
        subscription: e.signIn !== undefined,
        oauthLabel: e.oauthLabel,
      })),
      fields: {
        provider: g.id,
        label: g.entries[0]?.providerName ?? g.id,
        modelId: providerModelId(
          g.entries,
          g.id,
          c?.modelId ?? (me.defaultProvider === g.id ? me.defaultModel : null),
        ),
        baseUrl: c?.baseUrl ?? "",
        reasoning: String(c?.reasoning ?? false),
        thinking: c?.thinkingLevel ?? "",
        maxTokens: String(c?.maxTokens ?? DEFAULT_MODEL_MAX_TOKENS),
        contextWindow: String(c?.contextWindow ?? DEFAULT_MODEL_CONTEXT_WINDOW),
        images: String(c?.supportsImages ?? false),
        limit: String(c?.maxImagesPerPrompt ?? ""),
      },
    };
  });
  const byId = new Map(providers.map((p) => [p.id, p]));
  const ordered = [
    ...providers.filter((p) => p.id === anthropic.id || p.connected),
    ...Array.from(featured, (id) => byId.get(id)!).filter(
      (p) => !p.connected && p.id !== anthropic.id,
    ),
    ...providers.filter((p) => !p.featured),
  ];
  const categories = (
    [
      ["fast", t("Quick")],
      ["everyday", t("Everyday")],
      ["complex", t("Complex")],
    ] as const
  ).map(([id, label]) => {
    const a = routing.categories.find((a) => a.category === id);
    const value = a ? `${a.provider}::${a.modelId}` : "";
    return {
      id,
      label,
      value,
      name:
        choices.categoryOptions.find((o) => o.key === value)?.label ?? a?.modelId ?? t("Default"),
      thinking: a?.thinkingLevel ?? "",
      levels: a ? thinkingChoices(data, value).levels.map(level) : [],
    };
  });
  const model = raw.botModel;
  const expired = auth?.status === "disconnected" && auth.expired === true;
  const thinking = model !== undefined ? thinkingChoices(data, model) : undefined;
  const missing =
    model !== undefined
      ? missingModelAccount(data, auth ? signedIn : undefined, model, expired)
      : null;
  const labels = { own: t("Each bot's own"), unavailable: t("Unavailable") };
  return JSON.stringify({
    botOptions:
      model !== undefined
        ? modelChoiceGroups(data, auth ? signedIn : undefined, model, {
            default: t("Default"),
            auto: t("Auto"),
            unavailable: t("Unavailable"),
          })
        : [],
    botLevels: thinking?.levels.map(level) ?? [],
    fallback: thinking?.fallback
      ? t("Default ({level})", { level: thinkingLevelLabel(thinking.fallback) })
      : t("Default"),
    missing,
    providers: ordered,
    initialProvider:
      catalog.find((entry) => entry.provider === me.defaultProvider)?.provider ??
      catalog[0]?.provider,
    emptyCatalog: catalog.length === 0,
    harnessAvailable: !!auth,
    signedIn,
    allowsDefault: !me.defaultProvider || isPiProvider(me.defaultProvider, routing),
    expired,
    decision,
    setup: !!raw["decision/providerConfig"] && !!unwrap(raw["decision/providerConfig"]),
    categories,
    levels: (["minimal", "low", "medium", "high", "xhigh", "max"] as const).map(level),
    memory: memoryModelChoices(data, signedIn, labels),
    night: memoryModelChoices(data, signedIn, labels, "nightModel"),
    value: choices.value,
    label: choices.label ?? t("Deployment default"),
    options: choices.options,
    categoryOptions: [
      { value: "", label: t("Default") },
      ...choices.categoryOptions.map((o) => ({ value: o.key, label: o.label })),
    ],
  });
}
function limits(v: Fields) {
  const supportsImages = v.images === "true";
  const limit = v.limit?.trim() ?? "";
  const maxTokens = parseModelMaxTokens(v.maxTokens ?? "");
  const contextWindow = parseModelContextWindow(v.contextWindow ?? "");
  const images = parseModelMaxImagesPerPrompt(limit, supportsImages);
  if (supportsImages && limit && images === undefined)
    return t("Enter a whole number from 1 to 1000 for the image limit.");
  if (!maxTokens)
    return t("Enter a whole number from 1 to {max} for maximum output tokens.", {
      max: MAX_MODEL_MAX_TOKENS,
    });
  if (!contextWindow)
    return t("Enter a whole number from 1 to {max} for the context limit.", {
      max: MAX_MODEL_CONTEXT_WINDOW,
    });
  return {
    supportsImages,
    maxTokens,
    contextWindow,
    maxImagesPerPrompt: supportsImages && !limit ? null : images,
  };
}
export function modelError(v: Fields) {
  const result = limits(v);
  return JSON.stringify(typeof result === "string" ? result : null);
}
export function modelRequest(path: string, v: Fields, secret: string) {
  const { provider = "", label = "", loginId = "", action = "status" } = v;
  const modelId = v.modelId?.trim() ?? "",
    apiKey = secret.trim(),
    baseUrl = v.baseUrl?.trim() ?? "";
  const category = v.category as ModelCategory,
    thinkingLevel = (v.thinking || null) as ThinkingLevel | null;
  switch (path) {
    case "preferences/update":
      if ("dreamOn" in v)
        return wire(path, {
          dreamOn: v.dreamOn === "true",
        } satisfies Input["preferences"]["update"]);
      if ("nightModel" in v)
        return wire(path, {
          nightModel: parseModelOptionKey(v.nightModel!),
        } satisfies Input["preferences"]["update"]);
      return wire(path, {
        memoryModel: parseModelOptionKey(v.memoryModel!),
      } satisfies Input["preferences"]["update"]);
    case "voice/catalog":
    case "voice/status":
    case "voice/credentials":
      return wire(path, {});
    case "voice/connect":
      return wire(path, { provider, apiKey } satisfies Input["voice"]["connect"]);
    case "voice/disconnect":
    case "voice/voices":
      return wire(path, { provider } satisfies Input["voice"]["disconnect"]);
    case "voice/setVoice":
      return wire(path, {
        provider,
        voiceId: v.voiceId ?? "",
      } satisfies Input["voice"]["setVoice"]);
    case "voice/prepare":
      return wire(path, {
        botId: v.botId,
        text: v.text ?? t("Hi, this is how I'll sound when I read replies out loud."),
      } satisfies Input["voice"]["prepare"]);
    case "usage/breakdown":
      return wire(path, {
        period: v.period === "all" || v.period === "7d" ? v.period : "30d",
        memoryCategories: true,
      } satisfies Input["usage"]["breakdown"]);
    case "me":
    case "models/list":
    case "models/routing":
    case "models/credentials":
    case "spaces/list":
    case "decision/providerConfig":
      return wire(path, {});
    case "models/harnessAuth":
      if (action === "submit")
        return wire(path, {
          action,
          loginId,
          code: apiKey,
        } satisfies Input["models"]["harnessAuth"]);
      if (action === "cancel")
        return wire(path, { action, loginId } satisfies Input["models"]["harnessAuth"]);
      if (action === "begin" || action === "status" || action === "logout")
        return wire(path, {
          action,
          loginId: loginId || undefined,
        } satisfies Input["models"]["harnessAuth"]);
      throw Error();
    case "models/setDefault":
      return wire(path, { provider, modelId } satisfies Input["models"]["setDefault"]);
    case "default": {
      if (v.value === "auto")
        return wire("models/setAuto", { enabled: true } satisfies Input["models"]["setAuto"]);
      const pair = parseModelOptionKey(v.value ?? "");
      if (!pair) throw Error();
      return wire("models/setDefault", pair satisfies Input["models"]["setDefault"]);
    }
    case "category": {
      if (!v.value)
        return wire("models/clearCategory", {
          category,
        } satisfies Input["models"]["clearCategory"]);
      const pair = parseModelOptionKey(v.value);
      if (!pair) throw Error();
      return wire("models/setCategory", {
        category,
        ...pair,
        thinkingLevel,
      } satisfies Input["models"]["setCategory"]);
    }
    case "models/beginOAuth":
      return wire(path, { provider, modelId, label } satisfies Input["models"]["beginOAuth"]);
    case "models/cancelOAuth":
    case "models/finishOAuth":
    case "models/completeOAuth":
      return wire(path, { loginId } satisfies Input["models"]["completeOAuth"]);
    case "models/submitOAuthCode":
      return wire(path, { loginId, code: apiKey } satisfies Input["models"]["submitOAuthCode"]);
    case "models/probeOpenAiCompatible":
      return wire(path, {
        baseUrl,
        apiKey: apiKey || undefined,
      } satisfies Input["models"]["probeOpenAiCompatible"]);
    case "models/connect": {
      if (provider !== OPENAI_COMPATIBLE_PROVIDER_ID)
        return wire(path, {
          provider,
          modelId,
          label,
          apiKey,
        } satisfies Input["models"]["connect"]);
      const reasoning = v.reasoning === "true";
      const parsed = limits(v);
      if (!openAiCompatibleConnectReady({ baseUrl, modelId }) || typeof parsed === "string")
        throw Error();
      return wire(path, {
        provider,
        modelId,
        label,
        baseUrl,
        apiKey: apiKey || undefined,
        reasoning,
        thinkingLevel: reasoning ? thinkingLevel : null,
        ...parsed,
      } satisfies Input["models"]["connect"]);
    }
    default:
      throw Error();
  }
}

export function usage(raw: string, dimension: UsageDimension | "", key: string) {
  const cells = unwrap<Out["usage"]["breakdown"]>(raw);
  const focus = dimension ? { dimension, key } : null;
  const labels = { bots: t("Bots"), models: t("Models"), categories: t("Categories") };
  const categories = {
    fast: t("Quick"),
    everyday: t("Everyday"),
    complex: t("Complex"),
    fixed: t("Fixed"),
    compaction: t("Compaction"),
    night: t("Memory review"),
    recall: t("Memory search"),
    unrecorded: t("Not recorded"),
  };
  return JSON.stringify(
    usageDimensions(focus).map((id) => {
      const { totals, rows } = pivotUsage(cells, id, focus);
      return {
        id,
        label: labels[id],
        totals,
        average: usageAverage(totals),
        rows: rows.map((r) => ({
          key: r.key,
          label:
            id === "bots"
              ? (r.bot?.name ?? t("Deleted bot"))
              : id === "models"
                ? r.model
                : categories[r.category],
          avatar: id === "bots" && !r.bot?.deleted ? r.bot?.avatarCharacter : undefined,
          deleted: id === "bots" && !!r.bot?.deleted,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          average: usageAverage(r),
        })),
      };
    }),
  );
}
