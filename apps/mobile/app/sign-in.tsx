import type { IntegrationSetupState } from "@tangow/contracts";
import { plateStill } from "@tangow/contracts";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useEffect, useState } from "react";
import { AccessibilityInfo, type ImageSourcePropType, Pressable, Text, View } from "react-native";
import { OnboardingField, OnboardingFrame, OnboardingLink } from "../components/onboarding-frame";
import { ServerSheet } from "../components/server-sheet";
import {
  currentApiBase,
  displayApiHost,
  loadSessionToken,
  type PasswordResetCapabilities,
  passwordResetCapabilities,
  requestPasswordReset,
  rpc,
  signIn,
  signUp,
  usesCustomApiBase,
} from "../lib/api";
import { type AuthMode, initialAuthMode } from "../lib/auth-routing";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";

/** `sent`: the reset link is on its way. `verify`: the new account waits for its mailbox proof. */
type Step = AuthMode | "sent" | "verify";

type AuthError = { text: string; code?: string };

const pave: ImageSourcePropType = require("@tangow/avatars/onboarding/pave-1600.webp");
const plate: Partial<Record<number, ImageSourcePropType>> = {
  4: require("@tangow/avatars/onboarding/plateau/p04-1600.webp"),
};

export default function SignIn() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  const { mode: requestedMode } = useLocalSearchParams<{ mode?: string | string[] }>();
  const [step, setStep] = useState<Step>(() => initialAuthMode(requestedMode));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<AuthError | null>(null);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [apiBase, setApiBase] = useState(() => currentApiBase());
  const [serverOpen, setServerOpen] = useState(false);
  const [reset, setReset] = useState<PasswordResetCapabilities | null>(null);

  useEffect(() => {
    void loadSessionToken().then((token) => {
      setHasSession(Boolean(token));
      setReady(true);
    });
  }, []);

  useEffect(() => {
    let active = true;
    setReset(null);
    void passwordResetCapabilities()
      .then((capabilities) => {
        if (active) setReset(capabilities);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [apiBase]);

  useEffect(() => {
    if (step === "sent") AccessibilityInfo.announceForAccessibility(t("A new key is on its way."));
    if (step === "verify") AccessibilityInfo.announceForAccessibility(t("Check your email"));
  }, [step, t]);

  if (!ready) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: tokens.background,
          justifyContent: "center",
          padding: 24,
        }}
      >
        <Text style={{ color: tokens.mutedForeground, textAlign: "center" }}>{t("Loading…")}</Text>
      </View>
    );
  }
  if (hasSession) return <Redirect href="/" />;

  function go(next: Step) {
    setStep(next);
    setError(null);
  }

  async function submit() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (step === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          throw new Error(t("Password recovery is not configured for this server"));
        }
        await requestPasswordReset(email.trim(), reset.resetUrl);
        setStep("sent");
        return;
      }
      if (step === "up") {
        const trimmedEmail = email.trim();
        const result = await signUp(
          trimmedEmail,
          password,
          name.trim() || trimmedEmail.split("@")[0] || "User",
        );
        if (result.verificationRequired) {
          setStep("verify");
          return;
        }
      } else {
        await signIn(email.trim(), password);
      }
      const setup =
        step === "up"
          ? await rpc<IntegrationSetupState>("integrationSetup/get").catch(() => null)
          : null;
      router.replace(setup?.needsSetup ? "/integration-setup" : "/");
    } catch (err) {
      setError(
        err instanceof Error
          ? { text: err.message, code: (err as { code?: string }).code }
          : { text: t("Could not continue") },
      );
    } finally {
      setPending(false);
    }
  }

  const custom = usesCustomApiBase(apiBase);
  const action = (label: string) => ({ label, onPress: () => void submit(), busy: pending });
  const backToSignIn = <OnboardingLink label={t("Back to sign in")} onPress={() => go("in")} />;
  const emailField = (invalid = false) => (
    <OnboardingField
      autoCapitalize="none"
      autoComplete="email"
      textContentType="emailAddress"
      keyboardType="email-address"
      placeholder={t("Email")}
      value={email}
      onChangeText={setEmail}
      invalid={invalid}
    />
  );
  const passwordField = (fresh: boolean, invalid = false) => (
    <OnboardingField
      autoComplete={fresh ? "new-password" : "current-password"}
      textContentType={fresh ? "newPassword" : "password"}
      placeholder={t("Password")}
      returnKeyType="go"
      secureTextEntry
      value={password}
      onChangeText={setPassword}
      onSubmitEditing={() => void submit()}
      invalid={invalid}
    />
  );

  const screens: Record<Step, () => Omit<ComponentProps<typeof OnboardingFrame>, "footer">> = {
    in: () => ({
      scene: pave,
      title: t("Got the key?"),
      action: action(t("Sign in")),
      children: (
        <>
          {emailField()}
          {passwordField(false, error?.code === "INVALID_EMAIL_OR_PASSWORD")}
        </>
      ),
      links: (
        <>
          {reset?.passwordReset && reset.resetUrl ? (
            <OnboardingLink label={t("Forgot password?")} onPress={() => go("forgot")} />
          ) : null}
          <OnboardingLink
            prompt={t("Don’t have an account?")}
            label={t("Sign up")}
            onPress={() => go("up")}
          />
        </>
      ),
    }),
    forgot: () => ({
      scene: pave,
      title: t("Lost the key?"),
      action: action(t("Send reset link")),
      children: emailField(),
      links: backToSignIn,
    }),
    sent: () => ({
      scene: pave,
      title: t("A new key is on its way."),
      children: (
        <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("rowName") }}>
          {t("If {email} has an account, the link is in its inbox.", { email: email.trim() })}
        </Text>
      ),
      links: backToSignIn,
    }),
    up: () => ({
      scene: plate[plateStill.signup] ?? pave,
      title: t("Grab some clay."),
      action: action(t("Create account")),
      children: (
        <>
          <OnboardingField
            autoComplete="name"
            textContentType="name"
            placeholder={t("Name")}
            value={name}
            onChangeText={setName}
          />
          {emailField(
            error?.code === "EMAIL_NOT_ALLOWED" ||
              error?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
          )}
          {passwordField(true)}
        </>
      ),
      links: (
        <OnboardingLink
          prompt={t("Already have an account?")}
          label={t("Sign in")}
          onPress={() => go("in")}
        />
      ),
    }),
    verify: () => ({
      scene: plate[plateStill.check] ?? pave,
      title: t("Check your email"),
      links: backToSignIn,
    }),
  };

  return (
    <>
      <OnboardingFrame
        {...screens[step]()}
        status={error?.text}
        footer={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              custom
                ? t("Custom server {host}", { host: displayApiHost(apiBase) })
                : t("Use a custom server")
            }
            hitSlop={12}
            onPress={() => setServerOpen(true)}
            style={{ alignItems: "center", paddingHorizontal: 24, paddingBottom: 12 }}
          >
            {custom ? (
              <>
                <Text style={{ color: tokens.mutedForeground, fontSize: 12 }}>
                  {t("Custom server")}
                </Text>
                <Text style={{ color: tokens.mutedForeground, fontSize: 13, marginTop: 2 }}>
                  {displayApiHost(apiBase)}
                </Text>
              </>
            ) : (
              <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
                {t("Use a custom server")}
              </Text>
            )}
          </Pressable>
        }
      />
      <ServerSheet
        visible={serverOpen}
        current={apiBase}
        onClose={() => setServerOpen(false)}
        onSaved={(url) => {
          setApiBase(url);
          setServerOpen(false);
        }}
      />
    </>
  );
}
