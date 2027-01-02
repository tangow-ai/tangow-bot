import type { RunFailureKind } from "@tangow/contracts";
import type { ThreadRow } from "@tangow/core";
import { radii } from "@tangow/ui-tokens";
import * as Clipboard from "expo-clipboard";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../lib/appearance";
import { useDebugMode } from "../lib/debug-mode";
import { t, useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { NativeSymbol } from "./native-symbol";

type FailureItem = Extract<ThreadRow["item"], { kind: "failure" }>;

/** What a failed run says, in one line. */
export function runFailureSentence(failure: RunFailureKind): string {
  switch (failure) {
    case "missing_model":
      return t("No model connected");
    case "model_sign_in":
      return t("Argh, your sign-in to this model expired");
    case "model_limit":
      return t("Argh, this model has no usage left");
    case "model_unavailable":
      return t("Huh, this model isn't available");
    case "computer":
      return t("Huh, your bot's computer isn't responding");
    case "provider":
      return t("Huh, the model isn't responding");
    case "other":
      return t("Huh, your bot stopped partway through");
  }
}

function fixLabel(failure: RunFailureKind): string {
  if (failure === "missing_model") return t("Connect a model");
  if (failure === "model_sign_in") return t("Sign in again");
  return t("Change model");
}

/** The cross of a failure, grey once the bot ended another run since. */
export function FailureCross({ settled = false }: { settled?: boolean }) {
  const tokens = useMobileTokens();
  return (
    <View style={settled ? { opacity: 0.6 } : undefined}>
      <NativeSymbol
        ios="xmark.circle.fill"
        android="close-circle"
        size={18}
        color={settled ? tokens.mutedForeground : tokens.destructive}
      />
    </View>
  );
}

/** The one thing that repairs a failure, under its sentence. */
export function FailureFix({ failure, onFix }: { failure: RunFailureKind; onFix: () => void }) {
  useI18n();
  return <FailureButton label={fixLabel(failure)} onPress={onFix} />;
}

export function FailureButton({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={HIT_SLOP}
      style={({ pressed }) => [styles.fix, pressed && styles.fixPressed]}
    >
      <Text style={styles.fixLabel}>{label}</Text>
    </Pressable>
  );
}

/** Where a run failed: what happened in one line, and the button that repairs it when there is one. */
export function RunFailureLine({
  item,
  settled = false,
  onFix,
}: {
  item: FailureItem;
  settled?: boolean;
  onFix?: () => void;
}) {
  useI18n();
  const debug = useDebugMode();
  const error = item.error.trim();
  return (
    <FailureRow
      sentence={runFailureSentence(item.failure)}
      // Connecting a first model is a step to take, not a breakdown.
      cross={item.failure !== "missing_model"}
      settled={settled}
    >
      {onFix && !settled ? <FailureFix failure={item.failure} onFix={onFix} /> : null}
      {debug && error ? <FailureDetails error={error} /> : null}
    </FailureRow>
  );
}

export function FailureRow({
  sentence,
  cross = true,
  settled = false,
  children,
}: {
  sentence: string;
  cross?: boolean;
  settled?: boolean;
  children?: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.line}>
      {cross ? (
        <View style={styles.cross}>
          <FailureCross settled={settled} />
        </View>
      ) : null}
      <View style={styles.body}>
        <Text style={settled ? styles.settledSentence : styles.sentence}>{sentence}</Text>
        {children}
      </View>
    </View>
  );
}

/** Debug mode's original error text, folded until asked for. */
function FailureDetails({ error }: { error: string }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    void Clipboard.setStringAsync(error).then(
      () => setCopied(true),
      () => undefined,
    );
  return (
    <View style={styles.details}>
      <View style={styles.detailsHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Details")}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((current) => !current)}
          style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
        >
          <NativeSymbol
            ios={open ? "chevron.down" : "chevron.right"}
            android={open ? "chevron-down-outline" : "chevron-forward-outline"}
            size={12}
            color={tokens.mutedForeground}
          />
          <Text style={styles.toggleLabel}>{t("Details")}</Text>
        </Pressable>
        {open ? (
          <Pressable
            accessibilityRole="button"
            onPress={copy}
            hitSlop={{ left: 16, right: 16 }}
            style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
          >
            <Text style={styles.copyLabel}>{copied ? t("Copied") : t("Copy")}</Text>
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <ScrollView nestedScrollEnabled style={styles.panel} contentContainerStyle={styles.text}>
          <Text selectable style={styles.mono}>
            {error}
          </Text>
        </ScrollView>
      ) : null}
    </View>
  );
}

/** The button is 32 tall as on the web; its touch area is 44. */
const HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 };

function createStyles() {
  const tokens = mobileTokens();
  const sentence = nativeTextStyle("rowName", { weight: 500 });
  return StyleSheet.create({
    line: { flexDirection: "row", gap: 10, paddingVertical: 8 },
    // On the sentence's first line.
    cross: { height: sentence.lineHeight, justifyContent: "center" },
    body: { flex: 1, minWidth: 0, alignItems: "flex-start", gap: 10 },
    sentence: { color: tokens.foreground, ...sentence },
    settledSentence: {
      color: tokens.mutedForeground,
      ...nativeTextStyle("rowName", { weight: 400 }),
    },
    fix: {
      minHeight: 32,
      justifyContent: "center",
      paddingHorizontal: 14,
      paddingVertical: 4,
      // Round ends on one line; the largest text takes two, which a full pill would cut into.
      borderRadius: radii.draft,
      // The thread is greyer than a card: the plain option ring fades into it.
      boxShadow: `0 0 0 1px ${tokens.optionRingHover}`,
    },
    fixPressed: { backgroundColor: tokens.pressed, transform: [{ scale: 0.985 }] },
    fixLabel: { color: tokens.foreground, ...nativeTextStyle("meta", { weight: 500 }) },
    // The toggle is 44 tall around a 20 tall label: taking back 10 keeps it near its sentence.
    details: { alignSelf: "stretch", marginTop: -10 },
    detailsHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    toggle: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
    pressed: { opacity: 0.55 },
    toggleLabel: { color: tokens.mutedForeground, ...nativeTextStyle("meta") },
    copyLabel: { color: tokens.foreground, ...nativeTextStyle("meta", { weight: 500 }) },
    panel: {
      flexGrow: 0,
      maxHeight: 236,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: tokens.optionRing,
      backgroundColor: tokens.muted,
    },
    text: { paddingHorizontal: 16, paddingVertical: 14 },
    mono: {
      color: tokens.foreground,
      ...nativeTextStyle("mono"),
      fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    },
  });
}
