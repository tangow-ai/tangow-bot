import { radii } from "@tangow/ui-tokens";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import type { TextStyle } from "react-native";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance";
import { useDebugMode } from "../lib/debug-mode";
import { useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";
import { shadowsForAppearance } from "../lib/theme";
import { nativeTextStyle } from "../lib/typography";

type Failure = {
  /** What failed, in one line. */
  sentence: string;
  /** The person's own retry is running. An automatic one is never shown. */
  busy: boolean;
  onRetry: () => void;
};

/**
 * A screen that could not load anything: the sentence and its button, at one height on every tab.
 * It lies over the screen, so a list under it still pulls to refresh around the button.
 */
export function LoadFailure({
  sentence,
  busy,
  onRetry,
  action,
  detail,
  bottomInset,
}: Failure & {
  /** What the button says when it does something else than try again. */
  action?: string;
  /** The technical text, shown in debug mode only. */
  detail?: string | null;
  bottomInset: number;
}) {
  const styles = useThemedStyles(createStyles);
  const debug = useDebugMode();
  return (
    <View pointerEvents="box-none" style={styles.screen}>
      <View pointerEvents="none" style={styles.above} />
      <Text style={styles.sentence}>{sentence}</Text>
      <Retry
        busy={busy}
        onPress={onRetry}
        action={action}
        label={styles.buttonLabel}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      />
      {/* As tall as the space above, whatever it holds: the detail never moves the sentence. */}
      <View
        pointerEvents="box-none"
        style={[styles.below, { paddingBottom: Math.max(0, bottomInset - RAISED) }]}
      >
        {debug && detail ? <Detail text={detail} /> : null}
      </View>
    </View>
  );
}

/** The same failure over content that is still there: one line, with the action as a word. */
export function LoadFailureLine({ sentence, busy, onRetry }: Failure) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.line}>
      <Text style={styles.lineSentence}>{sentence}</Text>
      <Retry
        busy={busy}
        onPress={onRetry}
        label={styles.lineLabel}
        alignItems="flex-end"
        style={({ pressed }) => [styles.lineAction, pressed && styles.pressed]}
      />
    </View>
  );
}

function Retry({
  busy,
  onPress,
  action,
  label,
  style,
  alignItems = "center",
}: {
  busy: boolean;
  onPress: () => void;
  action?: string;
  label: TextStyle;
  style: Parameters<typeof Pressable>[0]["style"];
  /** Where the wheel stands in the word's place. */
  alignItems?: "center" | "flex-end";
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setHeld(false), RETRY_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [held]);
  const waiting = busy || held;
  const word = action ?? t("Try again");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={word}
      accessibilityState={{ busy: waiting, disabled: waiting }}
      disabled={waiting}
      onPress={() => {
        setHeld(true);
        onPress();
      }}
      style={style}
    >
      {/* The word keeps its place under the wheel, so nothing changes size. */}
      <Text style={[label, waiting && { opacity: 0 }]}>{word}</Text>
      {waiting ? (
        <View style={[StyleSheet.absoluteFill, styles.wheel, { alignItems }]}>
          <ActivityIndicator color={native.secondaryLabel} />
        </View>
      ) : null}
    </Pressable>
  );
}

function Detail({ text }: { text: string }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.detail}>
      <View style={styles.detailHeader}>
        <Text style={styles.detailTitle}>{t("Details")}</Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={{ left: 16, right: 16 }}
          onPress={() => void Clipboard.setStringAsync(text).catch(() => undefined)}
          style={({ pressed }) => [styles.copy, pressed && styles.pressed]}
        >
          <Text style={styles.copyLabel}>{t("Copy")}</Text>
        </Pressable>
      </View>
      <ScrollView style={styles.detailScroll}>
        <Text selectable style={styles.detailText}>
          {text}
        </Text>
      </ScrollView>
    </View>
  );
}

/** A retry shows at least this long: a refused connection fails at once. */
const RETRY_SHOWN_MS = 500;
const MARGIN = 16;
/** Optically centred: the block sits half of this above the middle of the screen. */
const RAISED = 42;

function createStyles() {
  const tokens = mobileTokens();
  const shadows = shadowsForAppearance(resolveMobileAppearance());
  return StyleSheet.create({
    screen: {
      ...StyleSheet.absoluteFill,
      alignItems: "center",
      paddingBottom: RAISED,
    },
    above: { flex: 1 },
    below: { flex: 1, alignSelf: "stretch", paddingTop: 24 },
    sentence: {
      color: tokens.foreground,
      textAlign: "center",
      paddingHorizontal: MARGIN,
      paddingBottom: 16,
      ...nativeTextStyle("title", { size: 17, leading: 22 / 17, weight: 600 }),
    },
    button: {
      minHeight: 44,
      minWidth: 112,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: radii.pill,
      // On the ambient light rather than in a card, where the resting ring would fade away.
      boxShadow: `0 0 0 1px ${tokens.optionRingHover}`,
    },
    buttonPressed: {
      backgroundColor: tokens.pressed,
      transform: [{ scale: 0.985 }],
    },
    buttonLabel: {
      color: tokens.foreground,
      ...nativeTextStyle("body", { weight: 500 }),
    },
    pressed: { opacity: 0.55 },
    wheel: { justifyContent: "center" },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: MARGIN,
      paddingHorizontal: MARGIN,
    },
    lineSentence: {
      flex: 1,
      paddingVertical: 8,
      color: tokens.foreground,
      ...nativeTextStyle("working"),
    },
    lineAction: { minHeight: 44, justifyContent: "center" },
    lineLabel: {
      color: tokens.foreground,
      ...nativeTextStyle("working", { weight: 500 }),
    },
    detail: {
      flexShrink: 1,
      marginHorizontal: MARGIN,
      paddingBottom: 14,
      borderRadius: radii.mobileGroup,
      backgroundColor: tokens.inboxCard,
      boxShadow: shadows.inboxCard,
    },
    detailHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: MARGIN,
    },
    detailTitle: { color: tokens.mutedForeground, ...nativeTextStyle("meta") },
    copy: { minHeight: 44, justifyContent: "center" },
    copyLabel: { color: tokens.foreground, ...nativeTextStyle("meta", { weight: 500 }) },
    detailScroll: { flexGrow: 0, maxHeight: 10 * 18, paddingHorizontal: MARGIN },
    detailText: {
      color: tokens.foreground,
      ...nativeTextStyle("mono"),
      fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    },
  });
}
