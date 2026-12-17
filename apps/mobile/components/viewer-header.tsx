import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { native, useMobileTokens, useResolvedAppearance } from "../lib/native";
import { shadowsForAppearance } from "../lib/theme";
import { nativeTextStyle } from "../lib/typography";
import { GlassBackdrop } from "./glass";
import { NativeSymbol } from "./native-symbol";

const BUTTON = 44;

/**
 * `NativeSymbol` fits a glyph's whole image into a square, so one size draws a wide or tall glyph
 * smaller than a square one. Each box is the glyph's image at 17 pt, regular weight, medium scale,
 * so all of them draw at the same weight of line as a bar button beside them.
 */
const SYMBOLS = {
  close: { ios: "xmark", android: "close", box: 18 },
  versions: { ios: "clock.arrow.circlepath", android: "time-outline", box: 21 },
  conversation: { ios: "bubble.left.and.bubble.right", android: "chatbubbles-outline", box: 28 },
  share: { ios: "square.and.arrow.up", android: "share-social-outline", box: 23 },
} as const;

/** One of the header's glyphs on a 44 pt target: the face of a button or of a menu's trigger. */
export function ViewerHeaderIcon({ symbol }: { symbol: keyof typeof SYMBOLS }) {
  const tokens = useMobileTokens();
  const { ios, android, box } = SYMBOLS[symbol];
  return (
    <View style={styles.button}>
      <NativeSymbol
        ios={ios}
        android={android}
        size={Platform.OS === "ios" ? box : 22}
        weight="regular"
        color={tokens.foreground}
      />
    </View>
  );
}

function HeaderButton({
  symbol,
  label,
  onPress,
}: {
  symbol: keyof typeof SYMBOLS;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.pressable, pressed && { backgroundColor: native.fill }]}
    >
      <ViewerHeaderIcon symbol={symbol} />
    </Pressable>
  );
}

/**
 * A full-screen viewer's header, as in the system's own viewers: close in a glass circle on the
 * leading side, the name, then the actions grouped in one glass capsule.
 */
export function ViewerHeader({
  title,
  onClose,
  versions,
  onShowInConversation,
  onShare,
  shareLabel,
}: {
  title: string;
  onClose: () => void;
  /** The Library's version menu, for a pile: its trigger's face is a `ViewerHeaderIcon`. */
  versions?: ReactNode;
  onShowInConversation?: () => void;
  onShare?: () => void;
  shareLabel?: string;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const edge = { boxShadow: shadowsForAppearance(useResolvedAppearance()).composerRest };
  const hasActions = !!versions || !!onShowInConversation || !!onShare;
  return (
    <View style={styles.header}>
      <View style={[styles.circle, edge]}>
        <GlassBackdrop radius={BUTTON / 2} />
        <HeaderButton symbol="close" label={t("Close preview")} onPress={onClose} />
      </View>
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={[
          styles.title,
          { color: tokens.foreground, ...nativeTextStyle("title", { size: 17, weight: 600 }) },
        ]}
      >
        {title}
      </Text>
      {hasActions ? (
        <View style={[styles.capsule, edge]}>
          <GlassBackdrop radius={BUTTON / 2} />
          {versions}
          {onShowInConversation ? (
            <HeaderButton
              symbol="conversation"
              label={t("Show in conversation")}
              onPress={() => {
                onClose();
                onShowInConversation();
              }}
            />
          ) : null}
          {onShare ? (
            <HeaderButton symbol="share" label={shareLabel ?? t("Share")} onPress={onShare} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  circle: { width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2 },
  capsule: { flexDirection: "row", height: BUTTON, borderRadius: BUTTON / 2 },
  title: { flex: 1 },
  pressable: { borderRadius: BUTTON / 2, overflow: "hidden" },
  button: { width: BUTTON, height: BUTTON, alignItems: "center", justifyContent: "center" },
});
