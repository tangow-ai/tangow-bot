import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, Text, View } from "react-native";
import { OnboardingField, OnboardingFrame, OnboardingLink } from "../components/onboarding-frame";
import { ServerSheet } from "../components/server-sheet";
import type { MobileMe, PasswordResetCapabilities } from "../lib/api";
import {
  currentApiBase,
  loadSessionToken,
  passwordResetCapabilities,
  requestPasswordReset,
  rpc,
  sendVerificationEmail,
  signIn,
  signUp,
} from "../lib/api";
import type { AuthMode } from "../lib/auth-routing";
import { initialAuthMode } from "../lib/auth-routing";
import { failureText } from "../lib/failure-text";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { leaveOnboarding } from "../lib/primary-onboarding";
import { explainedError } from "../lib/server-error";
import { nativeTextStyle } from "../lib/typography";

/** `sent`: the reset link is on its way. `verify`: the new account waits for its mailbox proof. */
type Step = AuthMode | "sent" | "verify";

type AuthError = { text: string; code?: string };

const SENT_MS = 2_000;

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
  const [verificationSent, setVerificationSent] = useState(false);

  useEffect(() => {
    if (!verificationSent) return;
    const timer = setTimeout(() => setVerificationSent(false), SENT_MS);
    return () => clearTimeout(timer);
  }, [verificationSent]);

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
    if (step === "verify") AccessibilityInfo.announceForAccessibility(t("Check your email."));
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
    if (pending || (step === "verify" && verificationSent)) return;
    setPending(true);
    setError(null);
    try {
      if (step === "verify") {
        await sendVerificationEmail(email.trim());
        setVerificationSent(true);
        return;
      }
      if (step === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          throw explainedError(t("Password recovery is not configured for this server"));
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
        const me = await rpc<MobileMe>("me").catch(() => null);
        if (me?.needsModel) router.replace("/onboarding");
        else await leaveOnboarding(me?.primaryBotId, router);
        return;
      }
      await signIn(email.trim(), password);
      router.replace("/");
    } catch (err) {
      setError({
        text: failureText(err, t("Could not continue")),
        code: (err as { code?: string } | null)?.code,
      });
    } finally {
      setPending(false);
    }
  }

  const action = (label: string) => ({ label, onPress: () => void submit(), busy: pending });
  const backToSignIn = <OnboardingLink label={t("Back to sign in")} onPress={() => go("in")} />;
  // A step with nothing left to submit ends on the way back, in the main button's place.
  const backAction = { label: t("Back to sign in"), onPress: () => go("in"), busy: false };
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

  const [sentBefore, sentAfter = ""] = t("Open the link sent to {email}.").split("{email}");
  const screens: Record<Step, () => Omit<ComponentProps<typeof OnboardingFrame>, "corner">> = {
    welcome: () => ({
      scene: "welcome",
      poster: true,
      title: `${t("Mold a bot.")}\n${t("Give it a job.")}`,
      action: { label: t("Sign up"), onPress: () => go("up"), busy: false },
      links: <OnboardingLink label={t("Sign in")} onPress={() => go("in")} />,
    }),
    in: () => ({
      scene: "pave",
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
      scene: "pave",
      title: t("Lost the key?"),
      action: action(t("Send reset link")),
      children: emailField(),
      links: backToSignIn,
    }),
    sent: () => ({
      scene: "pave",
      title: t("A new key is on its way."),
      children: (
        <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("body") }}>
          {t("If {email} has an account, the link is in its inbox.", { email: email.trim() })}
        </Text>
      ),
      action: backAction,
      links: null,
    }),
    up: () => ({
      scene: "signup",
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
      scene: "check",
      title: `${t("Check your email.")}\n${t("The clay will keep.")}`,
      children: (
        <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("body") }}>
          {sentBefore}
          <Text style={{ color: tokens.foreground }}>{email.trim()}</Text>
          {sentAfter}
        </Text>
      ),
      action: {
        label: verificationSent ? t("Sent") : t("Send again"),
        onPress: () => void submit(),
        busy: pending,
        disabled: verificationSent,
        outline: true,
      },
      links: <OnboardingLink label={t("Use another email")} onPress={() => go("up")} />,
    }),
  };

  return (
    <>
      <OnboardingFrame
        {...screens[step]()}
        status={error?.text}
        corner={
          <Pressable accessibilityRole="button" hitSlop={16} onPress={() => setServerOpen(true)}>
            <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>{t("Server")}</Text>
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
