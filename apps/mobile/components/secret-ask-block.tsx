import { radii, sizes } from "@tangow/ui-tokens";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { MobileMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { CapsuleButton } from "./AskActions";
import { FramedBlock } from "./framed-block";
import type { MessageActionProps } from "./message-actions-sheet";

export function SecretAskBlock({
  ask,
  canAnswer,
  onAnswer,
  actionProps,
}: {
  ask: Extract<MobileMessage["blocks"][number], { kind: "ask" }>;
  canAnswer: boolean;
  onAnswer: (answer: string) => Promise<void>;
  actionProps: MessageActionProps;
}) {
  const tokens = useMobileTokens();
  const router = useRouter();
  const { t } = useI18n();
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const secretLabel =
    ask.purpose === "password"
      ? t("Password")
      : ask.purpose === "api_key"
        ? t("API key")
        : t("Code");

  async function submit() {
    if (submitting || answer.length === 0) return;
    const submitValue = answer;
    setSubmitting(true);
    setError(null);
    setAnswer("");
    try {
      await onAnswer(submitValue);
    } catch {
      setError(t("Could not send answer"));
    } finally {
      setSubmitting(false);
    }
  }

  const answeredLine =
    ask.status === "answered" ? (
      ask.credential ? (
        <Text
          accessibilityRole="link"
          onPress={() => router.push("/vault")}
          style={{
            color: tokens.foreground,
            textDecorationLine: "underline",
            ...nativeTextStyle("meta"),
          }}
        >
          {t("Saved in Vault")}
        </Text>
      ) : (
        t("Saved")
      )
    ) : !canAnswer ? (
      t("Waiting for this bot’s response.")
    ) : undefined;

  return (
    <FramedBlock
      question={<Text {...actionProps}>{ask.text}</Text>}
      consequence={ask.credential?.origin}
      answered={answeredLine}
      actions={
        answeredLine === undefined ? (
          <CapsuleButton
            kind="primary"
            height={sizes.mobileStack}
            label={submitting ? t("Saving…") : t("Save")}
            disabled={answer.length === 0 || submitting}
            onPress={() => void submit()}
          />
        ) : undefined
      }
    >
      {answeredLine === undefined ? (
        <View style={{ gap: 10 }}>
          <TextInput
            accessibilityLabel={secretLabel}
            value={answer}
            onChangeText={setAnswer}
            placeholder={secretLabel}
            placeholderTextColor={tokens.mutedForeground}
            secureTextEntry
            autoComplete="off"
            autoCorrect={false}
            autoCapitalize="none"
            editable={!submitting}
            onSubmitEditing={() => void submit()}
            style={{
              minHeight: 44,
              borderRadius: radii.card,
              borderWidth: 1,
              borderColor: tokens.outline,
              backgroundColor: tokens.surface,
              color: tokens.foreground,
              paddingHorizontal: 14,
              paddingVertical: 10,
              ...nativeTextStyle("body"),
            }}
          />
          {error ? (
            <Text style={{ color: tokens.destructive, ...nativeTextStyle("meta") }}>{error}</Text>
          ) : null}
        </View>
      ) : null}
    </FramedBlock>
  );
}
