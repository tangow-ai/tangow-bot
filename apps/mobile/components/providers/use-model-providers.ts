import type { ModelOAuthBegin, ModelRouting, ThinkingLevel } from "@tangow/contracts";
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
import {
  anthropicKeyConnection,
  canSwitchServerModel,
  createModelProbe,
  featuredModelProviders,
  initialModelProbeState,
  isPiProvider,
  modelProviderGroups,
  providerModelId,
} from "@tangow/core";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Linking } from "react-native";
import type { MobileMe, MobileModel, MobileModelCredential } from "../../lib/api";
import { rpc } from "../../lib/api";
import { failureText } from "../../lib/failure-text";
import { useI18n } from "../../lib/i18n";
import {
  cancelModelOAuthAttempt,
  finishModelOAuthAttempt,
  waitForModelOAuth,
} from "../../lib/model-auth";
import { returnToVoice } from "../../lib/voice-request";

/** Model provider keys: catalog, credentials, the picked provider's form and subscription sign-in. */
/** `initialProvider` opens on that provider instead of the space default's. */
export function useModelProviders(initialProvider?: string) {
  const { t } = useI18n();
  const [routing, setRouting] = useState<ModelRouting>({
    auto: false,
    claudeAutoAvailable: false,
    categories: [],
  });
  const [catalog, setCatalog] = useState<MobileModel[]>([]);
  const [credentials, setCredentials] = useState<MobileModelCredential[]>([]);
  const [me, setMe] = useState<MobileMe | null>(null);
  const [provider, setProvider] = useState(initialProvider ?? "");
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [modelId, setModelId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [reasoning, setReasoning] = useState(false);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel | null>(null);
  const [maxTokens, setMaxTokens] = useState(String(DEFAULT_MODEL_MAX_TOKENS));
  const [contextWindow, setContextWindow] = useState(String(DEFAULT_MODEL_CONTEXT_WINDOW));
  const [supportsImages, setSupportsImages] = useState(false);
  const [maxImagesPerPrompt, setMaxImagesPerPrompt] = useState("");
  const [showEndpointHelp, setShowEndpointHelp] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [{ models: probeModels, probing }, setProbe] = useState(initialModelProbeState);
  const [modelProbe] = useState(() => createModelProbe(setProbe));
  const resetOpenAiCompatibleProbe = modelProbe.reset;
  const [oauth, setOauth] = useState<ModelOAuthBegin | null>(null);
  const [pasteCode, setPasteCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<"connect" | "default" | null>(null);
  const [oauthPending, setOauthPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const oauthAbortRef = useRef<AbortController | null>(null);
  const oauthLoginIdRef = useRef<string | null>(null);
  const oauthCodeSubmittingRef = useRef(false);

  const cancelOAuth = useCallback(() => {
    const loginId = oauthLoginIdRef.current;
    oauthLoginIdRef.current = null;
    cancelModelOAuthAttempt(oauthAbortRef, () => {
      setOauth(null);
      setOauthPending(false);
    });
    if (loginId) void rpc("models/cancelOAuth", { loginId }).catch(() => undefined);
  }, []);

  const load = useCallback(async (preferredProvider?: string) => {
    setError(null);
    const [nextMe, nextCatalog, nextCredentials, nextRouting] = await Promise.all([
      rpc<MobileMe>("me"),
      rpc<MobileModel[]>("models/list"),
      rpc<MobileModelCredential[]>("models/credentials"),
      rpc<ModelRouting>("models/routing"),
    ]);
    const nextProvider =
      (preferredProvider &&
      (preferredProvider === "anthropic" ||
        nextCatalog.some((entry) => entry.provider === preferredProvider))
        ? preferredProvider
        : nextCatalog.find((entry) => entry.provider === nextMe.defaultProvider)?.provider) ??
      nextCatalog[0]?.provider ??
      "";
    const nextCredential = nextCredentials.find((entry) => entry.provider === nextProvider);
    setMe(nextMe);
    setRouting(nextRouting);
    setCatalog(nextCatalog);
    setCredentials(nextCredentials);
    resetOpenAiCompatibleProbe();
    setProvider(nextProvider);
    setModelId(
      providerModelId(
        nextCatalog,
        nextProvider,
        nextCredential?.modelId ??
          (nextMe.defaultProvider === nextProvider ? nextMe.defaultModel : null),
      ),
    );
    if (nextProvider === OPENAI_COMPATIBLE_PROVIDER_ID) {
      setBaseUrl(nextCredential?.baseUrl ?? "");
      setReasoning(nextCredential?.reasoning ?? false);
      setThinkingLevel(nextCredential?.thinkingLevel ?? null);
      setMaxTokens(String(nextCredential?.maxTokens ?? DEFAULT_MODEL_MAX_TOKENS));
      setContextWindow(String(nextCredential?.contextWindow ?? DEFAULT_MODEL_CONTEXT_WINDOW));
      setSupportsImages(nextCredential?.supportsImages ?? false);
      setMaxImagesPerPrompt(String(nextCredential?.maxImagesPerPrompt ?? ""));
    }
  }, []);

  /** After a change that went through: a failed read says so itself, never that the change failed. */
  async function loadChange() {
    try {
      await load(provider);
      return true;
    } catch (err) {
      setError(failureText(err, t("Could not load model settings")));
      return false;
    }
  }

  const reload = useCallback(() => {
    setLoading(true);
    void load(initialProvider)
      .catch((err: unknown) => setError(failureText(err, t("Could not load model settings"))))
      .finally(() => setLoading(false));
  }, [load, initialProvider]);

  useFocusEffect(
    useCallback(() => {
      reload();
      return () => {
        modelProbe.invalidate();
        cancelOAuth();
      };
    }, [cancelOAuth, reload]),
  );

  const groups = useMemo(() => modelProviderGroups(catalog, credentials), [catalog, credentials]);
  const featuredProviders = useMemo(() => {
    const featured = featuredModelProviders(
      groups.map((group) => group.entries[0]!),
      provider,
    );
    const byId = new Map(groups.map((group) => [group.id, group]));
    return [
      ...groups.filter((group) => group.connected),
      ...featured.map((entry) => byId.get(entry.provider)!).filter((group) => !group.connected),
    ];
  }, [groups, provider]);
  const isOpenAiCompatible = provider === OPENAI_COMPATIBLE_PROVIDER_ID;
  const credential = credentials.find((entry) => entry.provider === provider);
  const anthropic = anthropicKeyConnection(
    credentials,
    t("Anthropic API key"),
    t("Billed to your Anthropic account."),
  );
  const modelsForProvider =
    provider === anthropic.id
      ? anthropic.entries
      : catalog.filter((entry) => entry.provider === provider);
  const selected = modelsForProvider.find((entry) => entry.id === modelId) ?? modelsForProvider[0];
  const canSwitchModel = canSwitchServerModel(credential, modelId);
  const acceptsKey = selected?.auth !== "oauth";
  const subscriptionSignIn = selected?.signIn !== undefined;
  const busy = pending !== null || oauthPending;
  const effectiveBaseUrl = baseUrl.trim();
  const openAiCompatibleReady = openAiCompatibleConnectReady({
    baseUrl: effectiveBaseUrl,
    modelId,
  });

  function updateBaseUrl(nextBaseUrl: string) {
    setBaseUrl(nextBaseUrl);
    resetOpenAiCompatibleProbe();
    setError(null);
    setNotice(null);
  }

  function updateApiKey(nextApiKey: string) {
    setApiKey(nextApiKey);
    resetOpenAiCompatibleProbe();
  }

  function chooseProvider(nextProvider: string) {
    cancelOAuth();
    const nextCredential = credentials.find((entry) => entry.provider === nextProvider);
    setProvider(nextProvider);
    setReasoning(nextCredential?.reasoning ?? false);
    setThinkingLevel(nextCredential?.thinkingLevel ?? null);
    setMaxTokens(String(nextCredential?.maxTokens ?? DEFAULT_MODEL_MAX_TOKENS));
    setContextWindow(String(nextCredential?.contextWindow ?? DEFAULT_MODEL_CONTEXT_WINDOW));
    setSupportsImages(nextCredential?.supportsImages ?? false);
    setMaxImagesPerPrompt(String(nextCredential?.maxImagesPerPrompt ?? ""));
    setModelId(providerModelId(catalog, nextProvider, nextCredential?.modelId));
    setBaseUrl(
      nextProvider === OPENAI_COMPATIBLE_PROVIDER_ID ? (nextCredential?.baseUrl ?? "") : "",
    );
    setApiKey("");
    resetOpenAiCompatibleProbe();
    setError(null);
    setNotice(null);
  }

  async function probeServerModels() {
    if (!baseUrl.trim()) return;
    setError(null);
    setNotice(null);
    await modelProbe.probe({
      baseUrl,
      apiKey,
      request: (input) => rpc<{ models: string[] }>("models/probeOpenAiCompatible", input),
      onSuccess: (models) => {
        setModelId((current) => current.trim() || models[0] || "");
        setNotice(
          models.length === 0
            ? t("Server found. Enter a model name.")
            : models.length === 1
              ? t("Found {count} model.", { count: 1 })
              : t("Found {count} models.", { count: models.length }),
        );
      },
      onError: (err) => setError(failureText(err, t("Could not reach this model server"))),
    });
  }

  async function setModelDefault() {
    if (!selected || !canSwitchModel) return;
    setError(null);
    setNotice(null);
    setPending("default");
    try {
      await rpc("models/setDefault", { provider: selected.provider, modelId: modelId.trim() });
      if (await loadChange()) setNotice(t("Model updated."));
    } catch (err) {
      setError(failureText(err, t("Could not change the default model")));
    } finally {
      setPending(null);
    }
  }

  async function connectKey() {
    if (!selected) return;
    if (isOpenAiCompatible) {
      if (!effectiveBaseUrl || !modelId.trim()) return;
    } else if (!apiKey.trim()) {
      return;
    }
    const parsedMaxImagesPerPrompt = parseModelMaxImagesPerPrompt(
      maxImagesPerPrompt,
      supportsImages,
    );
    if (supportsImages && maxImagesPerPrompt.trim() && parsedMaxImagesPerPrompt === undefined) {
      setError(t("Enter a whole number from 1 to 1000 for the image limit."));
      return;
    }
    const maxImagesPerPromptInput =
      supportsImages && !maxImagesPerPrompt.trim() ? null : parsedMaxImagesPerPrompt;

    const parsedMaxTokens = parseModelMaxTokens(maxTokens);
    if (parsedMaxTokens === undefined) {
      setError(
        t("Enter a whole number from 1 to {max} for maximum output tokens.", {
          max: MAX_MODEL_MAX_TOKENS,
        }),
      );
      return;
    }
    const parsedContextWindow = parseModelContextWindow(contextWindow);
    if (parsedContextWindow === undefined) {
      setError(
        t("Enter a whole number from 1 to {max} for the context limit.", {
          max: MAX_MODEL_CONTEXT_WINDOW,
        }),
      );
      return;
    }
    setError(null);
    setNotice(null);
    setPending("connect");
    try {
      const connected = await rpc<MobileModelCredential>(
        "models/connect",
        isOpenAiCompatible
          ? {
              provider: selected.provider,
              baseUrl: effectiveBaseUrl,
              modelId: modelId.trim(),
              reasoning,
              thinkingLevel: reasoning ? thinkingLevel : null,
              maxTokens: parsedMaxTokens,
              contextWindow: parsedContextWindow,
              supportsImages,
              maxImagesPerPrompt: maxImagesPerPromptInput,
              apiKey: apiKey.trim() || undefined,
              label: selected.providerName ?? selected.provider,
            }
          : {
              provider: selected.provider,
              apiKey: apiKey.trim(),
              modelId: selected.id,
              label: selected.providerName ?? selected.provider,
            },
      );
      setApiKey("");
      if (!(await loadChange())) return;
      setNotice(
        isOpenAiCompatible ||
          !connected.isDefault ||
          (me?.defaultProvider && !isPiProvider(me.defaultProvider, routing))
          ? t("Saved.")
          : t("Connected and using {label}.", { label: selected.label }),
      );
    } catch (err) {
      setError(failureText(err, t("Could not connect this provider")));
    } finally {
      setPending(null);
    }
  }

  async function finishSubscriptionSignIn(loginId: string, controller: AbortController) {
    await waitForModelOAuth(loginId, controller.signal);
    if (controller.signal.aborted) return;
    const connected = await rpc<MobileModelCredential>(
      "models/finishOAuth",
      { loginId },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    oauthLoginIdRef.current = null;
    setOauth(null);
    if (!(await loadChange()) || controller.signal.aborted) return;
    setNotice(
      !connected.isDefault || (me?.defaultProvider && !isPiProvider(me.defaultProvider, routing))
        ? t("Saved.")
        : t("Connected and using {label}.", { label: selected?.label ?? t("this model") }),
    );
    void returnToVoice();
  }

  async function startSubscriptionSignIn() {
    if (!selected) return;
    setError(null);
    setNotice(null);
    setOauthPending(true);
    const controller = new AbortController();
    oauthAbortRef.current = controller;
    let waitingForCode = false;
    try {
      const started = await rpc<ModelOAuthBegin>(
        "models/beginOAuth",
        {
          provider: selected.provider,
          modelId: selected.id,
          label: selected.providerName ?? selected.provider,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      oauthLoginIdRef.current = started.loginId;
      setPasteCode("");
      setOauth(started);
      await Linking.openURL(started.verificationUri);
      waitingForCode = started.mode === "auth-url";
      if (!waitingForCode) await finishSubscriptionSignIn(started.loginId, controller);
    } catch (err) {
      if (controller.signal.aborted) return;
      const loginId = oauthLoginIdRef.current;
      oauthLoginIdRef.current = null;
      if (loginId) void rpc("models/cancelOAuth", { loginId }).catch(() => undefined);
      setError(
        failureText(err, loginId ? t("Could not finish sign-in") : t("Could not start sign-in")),
      );
      setOauth(null);
    } finally {
      if (!waitingForCode) {
        finishModelOAuthAttempt(oauthAbortRef, controller, () => setOauthPending(false));
      }
    }
  }

  async function submitOAuthCode() {
    if (oauth?.mode !== "auth-url" || oauthCodeSubmittingRef.current) return;
    const controller = oauthAbortRef.current;
    const code = pasteCode.trim();
    if (!controller || !code) return;
    oauthCodeSubmittingRef.current = true;
    setPasteCode("");
    setError(null);
    let submitted = false;
    let retryable = false;
    try {
      await rpc(
        "models/submitOAuthCode",
        { loginId: oauth.loginId, code },
        {
          signal: controller.signal,
        },
      );
      submitted = true;
      await finishSubscriptionSignIn(oauth.loginId, controller);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (submitted) {
        oauthLoginIdRef.current = null;
        setOauth(null);
        void rpc("models/cancelOAuth", { loginId: oauth.loginId }).catch(() => undefined);
      } else {
        retryable = true;
        setPasteCode(code);
      }
      setError(failureText(err, t("Could not finish sign-in")));
    } finally {
      oauthCodeSubmittingRef.current = false;
      if (!retryable) {
        finishModelOAuthAttempt(oauthAbortRef, controller, () => setOauthPending(false));
      }
    }
  }

  return {
    acceptsKey,
    apiKey,
    baseUrl,
    busy,
    cancelOAuth,
    catalog,
    chooseProvider,
    connectKey,
    contextWindow,
    credential,
    credentials,
    effectiveBaseUrl,
    error,
    featuredProviders,
    groups,
    canSwitchModel,
    isOpenAiCompatible,
    loading,
    maxImagesPerPrompt,
    me,
    setMe,
    maxTokens,
    modelId,
    modelsForProvider,
    notice,
    oauth,
    oauthPending,
    openAiCompatibleReady,
    pasteCode,
    pending,
    probeModels,
    probeServerModels,
    probing,
    provider,
    reasoning,
    reload,
    routing,
    selected,
    setContextWindow,
    setError,
    setMaxImagesPerPrompt,
    setMaxTokens,
    setModelDefault,
    setModelId,
    setPasteCode,
    setReasoning,
    setShowAdvanced,
    setShowAllProviders,
    setShowApiKey,
    setShowEndpointHelp,
    setSupportsImages,
    setThinkingLevel,
    showAdvanced,
    showAllProviders,
    showApiKey,
    showEndpointHelp,
    startSubscriptionSignIn,
    submitOAuthCode,
    subscriptionSignIn,
    supportsImages,
    thinkingLevel,
    updateApiKey,
    updateBaseUrl,
    visibleGroups: [anthropic, ...(showAllProviders ? groups : featuredProviders)],
  };
}
