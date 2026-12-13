import { Trans, useLingui } from "@lingui/react/macro";
import { useOnboardingClaude } from "@tangow/chat-ui/harness-auth";
import type { IntegrationSetupState } from "@tangow/contracts";
import {
  CLAUDE_CODE_PROVIDER,
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_TOKENS,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  openAiCompatibleConnectReady,
  PRIMARY_BOT_SPAWN_KEY,
} from "@tangow/contracts";
import { createModelProbe, initialModelProbeState } from "@tangow/core";
import { motion } from "@tangow/ui-tokens";
import { Button, FloatingField, FloatingSelect, Shimmer } from "@tangow/ui-web";
import type { FormEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ModelCatalogEntry } from "../lib/model-auth";
import { harnessAuth, rpc, selectSpace } from "../lib/rpc";
import { useModelOAuthSignIn } from "../lib/use-model-oauth-signin";
import { IntegrationsStep } from "./onboarding-integrations";
import type { FirstBotChoice } from "./onboarding-picker";
import { FirstBotStep } from "./onboarding-picker";
import { OnboardingScreen, PlateScene, RestingScene } from "./onboarding-screen";

const CUSTOM_MODEL_OPTION = "__tangow_custom_model__";

/**
 * Onboarding happens in the personal space, where the primary bot lives: the model is connected
 * there and the primary bot opens, whichever space was active.
 */
async function enterPersonalSpace(): Promise<string | null> {
  const me = await rpc.me();
  if (!me.primarySpaceId) return null;
  if (me.primarySpaceId !== me.spaceId && !selectSpace(me.primarySpaceId)) return null;
  return me.primaryBotId;
}

function providerLabel(entry: ModelCatalogEntry): string {
  return entry.provider === "openai-codex" ? "ChatGPT" : (entry.providerName ?? entry.provider);
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What the model step asks for: a key, a subscription sign-in, its wait, or a server of one's own. */
type ModelView = "claude" | "key" | "subscription" | "waiting" | "server";
type StepError = { text: string; field?: "key" | "url" | "code" };

export function OnboardingPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const [step, setStep] = useState<"loading" | "model" | "integrations">("loading");
  const [integrationSetup, setIntegrationSetup] = useState<IntegrationSetupState | null>(null);
  const needsIntegrationSetup = integrationSetup?.needsSetup ?? false;
  const [integrationServers, setIntegrationServers] = useState<string[]>([]);
  const [modelUserId, setModelUserId] = useState<string>();
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const [provider, setProvider] = useState("openrouter");
  const [modelId, setModelId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [manualModelId, setManualModelId] = useState(false);
  /** The key field a subscription or a server keeps behind a link, once asked for. */
  const [keyChosen, setKeyChosen] = useState(false);
  const [{ models: probeModels, probing }, setProbe] = useState(initialModelProbeState);
  const [modelProbe] = useState(() => createModelProbe(setProbe));
  const resetOpenAiCompatibleProbe = modelProbe.reset;
  /** `awake` plays the connected frames, the button held, before the next step. */
  const [phase, setPhase] = useState<"idle" | "connecting" | "awake">("idle");
  const claude = useOnboardingClaude(
    modelUserId,
    harnessAuth,
    (url) => window.open(url, "_blank", "noopener,noreferrer"),
    rpc.models.setDefault,
    () => setPhase("awake"),
  );
  const [error, setError] = useState<StepError | null>(null);
  const primaryBotId = useRef<string | null>(null);
  const leavingRef = useRef(false);
  /** The primary bot while its thread is empty: the person chooses who it is. */
  /** The primary bot to dress, set on its first arrival. */
  const [firstArrival, setFirstArrival] = useState<string | null>(null);

  const {
    oauth,
    pasteCode,
    setPasteCode,
    oauthPending,
    cancelOAuthAttempt,
    startSubscriptionSignIn,
    submitOAuthCode,
  } = useModelOAuthSignIn({
    onClearError: () => setError(null),
    onError: (text) => setError({ text, field: "code" }),
    onFinished: () => setPhase("awake"),
  });

  useEffect(() => {
    void enterPersonalSpace()
      .then((botId) => {
        primaryBotId.current = botId;
        return Promise.all([
          rpc.me(),
          rpc.models.list().catch(() => []),
          rpc.integrationSetup.get().catch(() => null),
        ]);
      })
      .then(([me, models, integrations]) => {
        setIntegrationSetup(integrations);
        setCatalog(models);
        const preferred =
          models.find(
            (entry) => entry.provider === me.defaultProvider && entry.id === me.defaultModel,
          ) ??
          models.find((entry) => entry.provider === me.defaultProvider) ??
          models[0];
        if (preferred) {
          setProvider(preferred.provider);
          setModelId(preferred.provider === OPENAI_COMPATIBLE_PROVIDER_ID ? "" : preferred.id);
        }
        if (me.needsModel) {
          setModelUserId(me.userId);
          setStep("model");
        } else if (integrations?.needsSetup) setStep("integrations");
        else void leaveForBot();
      })
      .catch(() => void leaveForBot());
    return () => {
      modelProbe.invalidate();
    };
  }, []);

  const providers = useMemo(() => {
    const seen = new Map<string, ModelCatalogEntry>();
    for (const entry of catalog) {
      if (!seen.has(entry.provider)) seen.set(entry.provider, entry);
    }
    return [...seen.values()];
  }, [catalog]);

  const modelsForProvider = useMemo(
    () => catalog.filter((entry) => entry.provider === provider),
    [catalog, provider],
  );

  const selected = modelsForProvider.find((entry) => entry.id === modelId) ?? modelsForProvider[0];
  const isOpenAiCompatible = provider === OPENAI_COMPATIBLE_PROVIDER_ID;
  const subscriptionSignIn = selected?.signIn !== undefined;
  const acceptsKey = selected?.auth !== "oauth";
  const signInLabel = selected?.oauthLabel ?? t`Sign in`;
  const view: ModelView = claude.selected
    ? "claude"
    : isOpenAiCompatible
      ? "server"
      : oauth
        ? "waiting"
        : subscriptionSignIn && !(acceptsKey && keyChosen)
          ? "subscription"
          : "key";
  const busy = phase !== "idle" || (claude.selected && claude.busy);
  const activeProvider = claude.selected ? CLAUDE_CODE_PROVIDER : provider;
  const canSaveModel = Boolean(
    selected &&
      modelId.trim() &&
      !oauthPending &&
      !busy &&
      (isOpenAiCompatible
        ? openAiCompatibleConnectReady({ baseUrl, modelId })
        : acceptsKey && apiKey.trim()),
  );

  function updateBaseUrl(nextBaseUrl: string) {
    setBaseUrl(nextBaseUrl);
    // Keep Other model… mode across URL edits; only provider change clears it.
    resetOpenAiCompatibleProbe();
    setError(null);
  }

  function updateApiKey(nextApiKey: string) {
    setApiKey(nextApiKey);
    resetOpenAiCompatibleProbe();
  }

  function selectProvider(nextProvider: string) {
    if (nextProvider === activeProvider) return;
    claude.select(nextProvider);
    cancelOAuthAttempt();
    setProvider(nextProvider);
    setApiKey("");
    setModelId(
      nextProvider === OPENAI_COMPATIBLE_PROVIDER_ID
        ? ""
        : (catalog.find((item) => item.provider === nextProvider)?.id ?? ""),
    );
    setBaseUrl("");
    setManualModelId(false);
    setKeyChosen(false);
    resetOpenAiCompatibleProbe();
    setError(null);
  }

  async function probeServerModels() {
    if (!baseUrl.trim()) return;
    setError(null);
    await modelProbe.probe({
      baseUrl,
      apiKey,
      request: rpc.models.probeOpenAiCompatible,
      onSuccess: (models) => {
        setModelId((current) => {
          const trimmed = current.trim();
          const next = trimmed || models[0] || "";
          // Stay in manual entry across re-probes so a typed id that matches a
          // discovered model cannot yank the freeform field back to the Select.
          setManualModelId(
            (wasManual) => wasManual || (Boolean(trimmed) && !models.includes(trimmed)),
          );
          return next;
        });
      },
      onError: (err) =>
        setError({
          text: err instanceof Error ? err.message : t`Could not reach this model server`,
          field: "url",
        }),
    });
  }

  async function saveModel() {
    if (!canSaveModel) return;
    setError(null);
    setPhase("connecting");
    const label = selected?.providerName ?? provider;
    try {
      await rpc.models.connect(
        isOpenAiCompatible
          ? {
              provider,
              baseUrl: baseUrl.trim(),
              modelId: modelId.trim(),
              reasoning: false,
              thinkingLevel: null,
              maxTokens: DEFAULT_MODEL_MAX_TOKENS,
              contextWindow: DEFAULT_MODEL_CONTEXT_WINDOW,
              supportsImages: false,
              apiKey: apiKey.trim() || undefined,
              label,
            }
          : { provider, apiKey, modelId, label },
      );
      setPhase("awake");
    } catch (err) {
      setPhase("idle");
      setError({
        text: err instanceof Error ? err.message : t`Could not save model`,
        field: isOpenAiCompatible && !(keyChosen && apiKey.trim()) ? "url" : "key",
      });
    }
  }

  function submitModel(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (claude.selected) {
      claude.proceed();
    } else if (view === "subscription") {
      void startSubscriptionSignIn({
        provider,
        modelId,
        label: selected?.providerName ?? provider,
      });
    } else if (view === "waiting") {
      void submitOAuthCode();
    } else {
      void saveModel();
    }
  }

  async function openPrimaryBot(botId: string) {
    for (const serverId of integrationServers) {
      await rpc.mcp.assignments.approve({ botId, serverId });
    }
    // Onboarding continues conversationally in the thread: greeting first,
    // then the focus choice (immediate for the primary bot).
    const started = await rpc.onboarding
      .start({ botId })
      .then(() => true)
      .catch(() => false);
    if (started) {
      await rpc.onboarding.promptFocus({ botId }).catch(() => undefined);
    }
    navigate(`/app/${botId}`);
  }

  /**
   * Where the steps end. The primary bot is chosen only on first arrival, while its thread is
   * still empty; once it has said anything it opens straight away.
   */
  async function leaveForBot() {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setError(null);
    try {
      const botId = primaryBotId.current ?? (await enterPersonalSpace());
      if (!botId) throw new Error(t`Could not open your bot`);
      primaryBotId.current = botId;
      const [bot, thread] = await Promise.all([
        rpc.bots.get({ botId }),
        rpc.threads.messages({ botId }),
      ]);
      // Only the bot Tangow made at sign-up, untouched yet, is dressed here; a bot the person chose keeps its look.
      if (bot.spawnKey !== PRIMARY_BOT_SPAWN_KEY || thread.entries.length)
        await openPrimaryBot(botId);
      else setFirstArrival(botId);
    } catch (err) {
      leavingRef.current = false;
      setStep("loading");
      setError({ text: err instanceof Error ? err.message : t`Could not open your bot` });
    }
  }

  /** The choice dresses the primary bot, held one cycle of the screen's dots however fast it lands. */
  async function choosePrimaryBot(botId: string, choice: FirstBotChoice) {
    await Promise.all([rpc.bots.update({ botId, ...choice }), wait(motion.dots)]);
    await openPrimaryBot(botId);
  }

  if (firstArrival) {
    const botId = firstArrival;
    return <FirstBotStep onChoose={(choice) => choosePrimaryBot(botId, choice)} />;
  }

  if (step === "model" && claude.available !== undefined) {
    const link = (label: ReactNode, onClick: () => void) => (
      <button type="button" className="rk-onboarding-link" disabled={busy} onClick={onClick}>
        {label}
      </button>
    );
    const keyField = (
      <FloatingField
        id="api-key"
        label={<Trans>API key</Trans>}
        type="password"
        autoComplete="new-password"
        value={apiKey}
        onChange={(e) => updateApiKey(e.target.value)}
        invalid={error?.field === "key"}
      />
    );
    // A fourth field lands below the scroll fold, so it takes the focus as it appears.
    const chooseKey = () => {
      cancelOAuthAttempt();
      setKeyChosen(true);
      requestAnimationFrame(() => document.getElementById("api-key")?.focus());
    };
    return (
      <OnboardingScreen
        scroll
        onSubmit={submitModel}
        title={<Trans>Plug in a brain.</Trans>}
        scene={
          <PlateScene
            step="model"
            awake={phase === "awake"}
            onAwake={() => (needsIntegrationSetup ? setStep("integrations") : void leaveForBot())}
          />
        }
        status={
          claude.error ? (
            <Trans>Try again</Trans>
          ) : error ? (
            error.text
          ) : phase === "connecting" || claude.saving ? (
            <Shimmer>
              <Trans>Connecting…</Trans>
            </Shimmer>
          ) : view === "waiting" || claude.pending ? (
            <Shimmer>
              <Trans>Waiting for sign-in…</Trans>
            </Shimmer>
          ) : null
        }
        actions={
          <>
            {claude.selected ? (
              <>
                <Button
                  type="submit"
                  size="full"
                  disabled={busy || claude.disabled}
                  aria-busy={claude.busy}
                >
                  {claude.pending ? (
                    <Trans>Submit</Trans>
                  ) : claude.connected ? (
                    <Trans>Continue</Trans>
                  ) : (
                    <Trans>Sign in</Trans>
                  )}
                </Button>
                {claude.pending ? link(<Trans>Cancel</Trans>, claude.cancel) : null}
              </>
            ) : view === "subscription" ? (
              <Button
                type="submit"
                size="full"
                disabled={oauthPending || busy}
                aria-busy={oauthPending}
              >
                {signInLabel}
              </Button>
            ) : view === "waiting" ? (
              <Button
                type="submit"
                size="full"
                disabled={oauth?.mode !== "auth-url" || !pasteCode.trim()}
              >
                <Trans>Submit</Trans>
              </Button>
            ) : (
              <Button
                type="submit"
                size="full"
                disabled={!canSaveModel}
                aria-busy={phase === "connecting"}
              >
                <Trans>Continue</Trans>
              </Button>
            )}
            {(view === "subscription" || view === "waiting") && acceptsKey
              ? link(<Trans>Or paste an API key</Trans>, chooseKey)
              : null}
            {view === "waiting" && !acceptsKey
              ? link(<Trans>Cancel</Trans>, () => cancelOAuthAttempt())
              : null}
            {view === "key" && subscriptionSignIn
              ? link(signInLabel, () => setKeyChosen(false))
              : null}
            {view === "server" && !keyChosen ? link(<Trans>Add API key</Trans>, chooseKey) : null}
          </>
        }
      >
        <FloatingSelect
          id="provider"
          label={<Trans>Provider</Trans>}
          value={activeProvider}
          disabled={busy}
          onChange={(e) => selectProvider(e.target.value)}
        >
          {claude.available ? (
            <option value={CLAUDE_CODE_PROVIDER}>{t`Claude subscription`}</option>
          ) : null}
          {providers.map((entry) => (
            <option key={entry.provider} value={entry.provider}>
              {providerLabel(entry)}
            </option>
          ))}
        </FloatingSelect>
        {claude.selected ? (
          claude.pending ? (
            <>
              <a
                href={claude.pending.verificationUri}
                target="_blank"
                rel="noreferrer"
                className="text-foreground underline"
              >
                claude.ai
              </a>
              <FloatingField
                id="claude-code"
                type="password"
                label={<Trans>Authorization code</Trans>}
                autoComplete="off"
                value={claude.code}
                onChange={(event) => claude.setCode(event.target.value)}
              />
            </>
          ) : null
        ) : view === "waiting" && oauth?.mode === "auth-url" ? (
          <>
            <p>
              <Trans>
                Finish signing in at{" "}
                <a
                  href={oauth.verificationUri}
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground underline"
                >
                  {new URL(oauth.verificationUri).hostname}
                </a>
                , then paste the code or the page’s address here.
              </Trans>
            </p>
            <FloatingField
              id="oauth-code"
              label={<Trans>Code or URL</Trans>}
              autoComplete="off"
              spellCheck={false}
              value={pasteCode}
              onChange={(e) => setPasteCode(e.target.value)}
              invalid={error?.field === "code"}
            />
          </>
        ) : view === "waiting" && oauth?.mode === "device-code" ? (
          <>
            <p>
              <Trans>
                Enter this code at{" "}
                <a
                  href={oauth.verificationUri}
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground underline"
                >
                  {oauth.verificationUri.replace(/^https:\/\//, "")}
                </a>
              </Trans>
            </p>
            <p className="font-mono text-[22px] tracking-[0.2em] text-foreground">
              {oauth.userCode}
            </p>
          </>
        ) : view === "server" ? (
          <>
            <FloatingField
              id="server-url"
              label={<Trans>Server URL</Trans>}
              autoComplete="off"
              value={baseUrl}
              onChange={(e) => updateBaseUrl(e.target.value)}
              invalid={error?.field === "url"}
              action={
                <button
                  type="button"
                  className="rk-field-action"
                  disabled={probing || !baseUrl.trim()}
                  onClick={() => void probeServerModels()}
                >
                  {probing ? (
                    <Shimmer>
                      <Trans>Finding…</Trans>
                    </Shimmer>
                  ) : (
                    <Trans>Find models</Trans>
                  )}
                </button>
              }
            />
            {probeModels.length && !manualModelId ? (
              <FloatingSelect
                id="model"
                label={<Trans>Model</Trans>}
                value={modelId}
                onChange={(e) => {
                  const next = e.target.value;
                  setManualModelId(next === CUSTOM_MODEL_OPTION);
                  setModelId(next === CUSTOM_MODEL_OPTION ? "" : next);
                }}
              >
                {probeModels.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_OPTION}>{t`Other model…`}</option>
              </FloatingSelect>
            ) : (
              <FloatingField
                id="model"
                label={<Trans>Model</Trans>}
                autoComplete="off"
                value={modelId}
                onChange={(e) => {
                  setManualModelId(true);
                  setModelId(e.target.value);
                }}
                action={
                  probeModels.length ? (
                    <button
                      type="button"
                      className="rk-field-action"
                      onClick={() => {
                        setManualModelId(false);
                        setModelId(probeModels[0] ?? "");
                      }}
                    >
                      <Trans>Use a found model</Trans>
                    </button>
                  ) : undefined
                }
              />
            )}
            {keyChosen ? keyField : null}
          </>
        ) : (
          <>
            <FloatingSelect
              id="model"
              label={<Trans>Model</Trans>}
              value={selected?.id ?? modelId}
              disabled={busy}
              onChange={(e) => {
                if (e.target.value === modelId) return;
                cancelOAuthAttempt();
                setModelId(e.target.value);
              }}
            >
              {modelsForProvider.map((entry) => (
                <option key={`${entry.provider}:${entry.id}`} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </FloatingSelect>
            {view === "key" && acceptsKey ? keyField : null}
          </>
        )}
      </OnboardingScreen>
    );
  }

  if (step === "integrations") {
    return (
      <IntegrationsStep
        onDone={() => void leaveForBot()}
        onServerConnected={(id) =>
          setIntegrationServers((current) => [...new Set([...current, id])])
        }
      />
    );
  }

  // While the account loads, the frame keeps the clay where the last step left it, so the next step's frames play on.
  return (
    <OnboardingScreen
      title={null}
      scene={<RestingScene />}
      status={error?.text ?? null}
      actions={
        error ? (
          <Button type="submit" size="full">
            <Trans>Try again</Trans>
          </Button>
        ) : null
      }
      onSubmit={(event) => {
        event.preventDefault();
        void leaveForBot();
      }}
    />
  );
}
