import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useState } from "react";
import { Linking, Pressable, Text } from "react-native";
import {
  OnboardingField,
  OnboardingFrame,
  OnboardingLink,
  OnboardingMenus,
} from "../components/onboarding-frame";
import { useModelProviders } from "../components/providers/use-model-providers";
import { ShimmerText } from "../components/shimmer-text";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { finishOnboarding, pathAfterModel } from "../lib/primary-onboarding";
import { nativeTextStyle } from "../lib/typography";

const OTHER_MODEL = "__tangow_other_model__";

/** What the step asks for: a key, a subscription sign-in, its wait, or a server of one's own. */
type ModelView = "key" | "subscription" | "waiting" | "server";

/** "Plug in a brain.": the new account's model, before anything else. */
export default function Onboarding() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  const m = useModelProviders();
  /** The key field a subscription or a server keeps behind a link, once asked for. */
  const [keyChosen, setKeyChosen] = useState(false);
  /** The server's model typed by hand, once "Other model…" was chosen. */
  const [manualModel, setManualModel] = useState(false);

  const { selected, oauth } = m;
  const view: ModelView = m.isOpenAiCompatible
    ? "server"
    : oauth
      ? "waiting"
      : m.subscriptionSignIn && !(m.acceptsKey && keyChosen)
        ? "subscription"
        : "key";
  /** Once the account has a model, the eyes open and the step moves on. */
  const awake = m.me?.needsModel === false;
  const connecting = m.pending === "connect";
  const held = m.loading || connecting || awake;
  const ready = Boolean(
    selected &&
      m.modelId.trim() &&
      (m.isOpenAiCompatible ? m.openAiCompatibleReady : m.acceptsKey && m.apiKey.trim()),
  );
  const signInLabel = selected?.oauthLabel ?? t("Sign in");
  // The catalog never loaded: nothing to pick, so the one way on is to ask again.
  const failed = !m.loading && m.catalog.length === 0 && Boolean(m.error);
  const invalid =
    m.error && !failed
      ? view === "waiting"
        ? "code"
        : view === "server" && !(keyChosen && m.apiKey.trim())
          ? "url"
          : "key"
      : null;

  function chooseKey() {
    m.cancelOAuth();
    setKeyChosen(true);
  }

  const muted = { color: tokens.mutedForeground, ...nativeTextStyle("body") };
  const linkTo = (uri: string, label: string) => (
    <Text
      accessibilityRole="link"
      style={{ color: tokens.foreground, textDecorationLine: "underline" }}
      onPress={() => void Linking.openURL(uri)}
    >
      {label}
    </Text>
  );
  const fieldAction = (label: string, onPress: () => void, busy = false) => (
    <Pressable accessibilityRole="button" hitSlop={8} disabled={busy} onPress={onPress}>
      {busy ? (
        <ShimmerText style={{ color: tokens.mutedForeground, ...nativeTextStyle("rowName") }}>
          {label}
        </ShimmerText>
      ) : (
        <Text style={{ color: tokens.foreground, ...nativeTextStyle("rowName") }}>{label}</Text>
      )}
    </Pressable>
  );
  const keyField = (
    <OnboardingField
      placeholder={t("API key")}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="off"
      importantForAutofill="no"
      textContentType="none"
      secureTextEntry
      autoFocus={keyChosen}
      editable={!held}
      value={m.apiKey}
      onChangeText={m.updateApiKey}
      returnKeyType="go"
      onSubmitEditing={() => void m.connectKey()}
      invalid={invalid === "key"}
    />
  );
  const providerLabel = (id: string, name: string) => (id === "openai-codex" ? "ChatGPT" : name);
  const providerRow = {
    label: t("Provider"),
    value: providerLabel(m.provider, m.groups.find((group) => group.id === m.provider)?.name ?? ""),
    options: m.groups.map((group) => ({
      value: group.id,
      label: providerLabel(group.id, group.name),
    })),
    selected: m.provider,
    onSelect: (next: string) => {
      if (next === m.provider) return;
      m.chooseProvider(next);
      setKeyChosen(false);
      setManualModel(false);
    },
  };

  let fields: ReactNode;
  if (view === "waiting" && oauth) {
    const [before, after = ""] = (
      oauth.mode === "auth-url"
        ? t("Finish signing in at {host}, then paste the code or the page’s address here.")
        : t("Enter this code at {host}")
    ).split("{host}");
    const host =
      oauth.mode === "auth-url"
        ? new URL(oauth.verificationUri).hostname
        : oauth.verificationUri.replace(/^https:\/\//, "");
    fields = (
      <>
        <OnboardingMenus rows={[providerRow]} disabled={held} />
        <Text style={muted}>
          {before}
          {linkTo(oauth.verificationUri, host)}
          {after}
        </Text>
        {oauth.mode === "auth-url" ? (
          <OnboardingField
            placeholder={t("Code or URL")}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            value={m.pasteCode}
            onChangeText={m.setPasteCode}
            returnKeyType="go"
            onSubmitEditing={() => void m.submitOAuthCode()}
            invalid={invalid === "code"}
          />
        ) : (
          <Text
            selectable
            style={{
              color: tokens.foreground,
              fontFamily: "monospace",
              fontSize: 22,
              letterSpacing: 4,
            }}
          >
            {oauth.userCode}
          </Text>
        )}
      </>
    );
  } else if (view === "server") {
    const found = m.probeModels.length > 0 && !manualModel;
    fields = (
      <>
        <OnboardingMenus rows={[providerRow]} disabled={held} />
        <OnboardingField
          placeholder={t("Server URL")}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          keyboardType="url"
          editable={!held}
          value={m.baseUrl}
          onChangeText={m.updateBaseUrl}
          invalid={invalid === "url"}
          action={
            m.baseUrl.trim()
              ? fieldAction(
                  m.probing ? t("Finding…") : t("Find models"),
                  () => void m.probeServerModels(),
                  m.probing,
                )
              : undefined
          }
        />
        {found ? (
          <OnboardingMenus
            disabled={held}
            rows={[
              {
                label: t("Model"),
                value: m.modelId,
                options: [
                  ...m.probeModels.map((id) => ({ value: id, label: id })),
                  { value: OTHER_MODEL, label: t("Other model…") },
                ],
                selected: m.modelId,
                onSelect: (next) => {
                  setManualModel(next === OTHER_MODEL);
                  m.setModelId(next === OTHER_MODEL ? "" : next);
                },
              },
            ]}
          />
        ) : (
          <OnboardingField
            placeholder={t("Model")}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            editable={!held}
            value={m.modelId}
            onChangeText={m.setModelId}
            action={
              m.probeModels.length
                ? fieldAction(t("Use a found model"), () => {
                    setManualModel(false);
                    m.setModelId(m.probeModels[0] ?? "");
                  })
                : undefined
            }
          />
        )}
        {keyChosen ? keyField : null}
      </>
    );
  } else {
    fields = (
      <>
        <OnboardingMenus
          disabled={held}
          rows={[
            providerRow,
            {
              label: t("Model"),
              value: selected?.label ?? "",
              options: m.modelsForProvider.map((entry) => ({
                value: entry.id,
                label: entry.label,
              })),
              selected: selected?.id ?? "",
              onSelect: (next) => {
                if (next === m.modelId) return;
                m.cancelOAuth();
                m.setModelId(next);
                m.setError(null);
              },
            },
          ]}
        />
        {view === "key" && m.acceptsKey ? keyField : null}
      </>
    );
  }

  const action = failed
    ? { label: t("Try again"), onPress: m.reload, busy: false }
    : view === "subscription"
      ? {
          label: signInLabel,
          onPress: () => void m.startSubscriptionSignIn(),
          busy: m.oauthPending || awake,
          disabled: m.loading,
        }
      : view === "waiting"
        ? {
            label: t("Submit"),
            onPress: () => void m.submitOAuthCode(),
            busy: awake,
            disabled: oauth?.mode !== "auth-url" || !m.pasteCode.trim(),
          }
        : {
            label: t("Continue"),
            onPress: () => void m.connectKey(),
            busy: connecting || awake,
            disabled: !ready,
          };

  const links = awake ? null : (view === "subscription" || view === "waiting") && m.acceptsKey ? (
    <OnboardingLink label={t("Or paste an API key")} onPress={chooseKey} />
  ) : view === "waiting" ? (
    <OnboardingLink label={t("Cancel")} onPress={m.cancelOAuth} />
  ) : view === "key" && m.subscriptionSignIn ? (
    <OnboardingLink label={signInLabel} onPress={() => setKeyChosen(false)} />
  ) : view === "server" && !keyChosen ? (
    <OnboardingLink label={t("Add API key")} onPress={chooseKey} />
  ) : null;

  return (
    <OnboardingFrame
      scene="model"
      title={t("Plug in a brain.")}
      awake={awake}
      onAwake={() =>
        void finishOnboarding(m.me)
          .then(pathAfterModel)
          .then((path) => router.dismissTo(path))
      }
      status={m.error}
      waiting={
        connecting ? t("Connecting…") : view === "waiting" ? t("Waiting for sign-in…") : null
      }
      action={action}
      links={links}
    >
      {fields}
    </OnboardingFrame>
  );
}
