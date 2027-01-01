import { sizes, tokensForAppearance } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { native, useResolvedAppearance } from "../lib/native";
import { shadowsForAppearance } from "../lib/theme";
import { nativeTextStyle } from "../lib/typography";
import { GlassBackdrop } from "./glass";
import { NativeSymbol } from "./native-symbol";

const BUTTON = sizes.composerTarget;

/**
 * `NativeSymbol` fits a glyph's whole image into a square, so one size draws a wide or tall glyph
 * smaller than a square one. Each box is tuned so the glyphs read as one size, about 20 pt across
 * in the capsule: the two bubbles are wide, the share arrow tall and narrow, the clock round. All
 * are drawn at the "medium" weight of the system's glass bar buttons.
 */
const SYMBOLS = {
  close: { ios: "xmark", android: "close", box: 20 },
  versions: { ios: "clock.arrow.circlepath", android: "time-outline", box: 21 },
  conversation: { ios: "bubble.left.and.bubble.right", android: "chatbubbles-outline", box: 23 },
  delete: { ios: "trash", android: "trash-outline", box: 21 },
  share: { ios: "square.and.arrow.up", android: "share-social-outline", box: 26 },
} as const;

/** The viewer's appearance: its own, or dark for a surface that is dark in both themes. */
function useHeaderAppearance(dark?: boolean) {
  const resolved = useResolvedAppearance();
  return dark ? "dark" : resolved;
}

/** One of the header's glyphs on a 44 pt target: the face of a button or of a menu's trigger. */
export function ViewerHeaderIcon({
  symbol,
  dark,
}: {
  symbol: keyof typeof SYMBOLS;
  dark?: boolean;
}) {
  const tokens = tokensForAppearance(useHeaderAppearance(dark));
  const { ios, android, box } = SYMBOLS[symbol];
  return (
    <View style={styles.button}>
      <NativeSymbol
        ios={ios}
        android={android}
        size={Platform.OS === "ios" ? box : 22}
        color={tokens.foreground}
      />
    </View>
  );
}

function HeaderButton({
  symbol,
  label,
  dark,
  onPress,
}: {
  symbol: keyof typeof SYMBOLS;
  label: string;
  dark?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pressable,
        pressed && {
          backgroundColor: dark ? tokensForAppearance("dark").mediaBackdropControl : native.fill,
        },
      ]}
    >
      <ViewerHeaderIcon symbol={symbol} dark={dark} />
    </Pressable>
  );
}

/**
 * A full-screen viewer's header, as in the system's own viewers: close in a glass circle on the
 * leading side, the name centred on the screen, then the actions grouped in one glass capsule.
 * `dark` is for a viewer on a black backdrop in both themes.
 */
export function ViewerHeader({
  title,
  subtitle,
  dark,
  closeLabel,
  onClose,
  versions,
  onShowInConversation,
  onDelete,
  onShare,
  shareLabel,
}: {
  title: string;
  /** A second, muted line under the title. */
  subtitle?: string;
  dark?: boolean;
  closeLabel?: string;
  onClose: () => void;
  /** The Library's version menu, for a pile: its trigger's face is a `ViewerHeaderIcon`. */
  versions?: ReactNode;
  onShowInConversation?: () => void;
  onDelete?: () => void;
  onShare?: () => void;
  shareLabel?: string;
}) {
  const { t } = useI18n();
  const appearance = useHeaderAppearance(dark);
  const tokens = tokensForAppearance(appearance);
  const edge = { boxShadow: shadowsForAppearance(appearance).composerRest };
  const hasActions = !!versions || !!onShowInConversation || !!onShare || !!onDelete;
  // As a navigation bar does: the name sits on the screen's centre, not the centre of the room left
  // between the buttons, and moves off it only as far as it must to clear them.
  const [layout, setLayout] = useState({ header: 0, slotX: 0, slotWidth: 0, width: 0 });
  const slack = Math.max(0, (layout.slotWidth - layout.width) / 2);
  const shift = layout.header
    ? Math.max(-slack, Math.min(slack, layout.header / 2 - (layout.slotX + layout.slotWidth / 2)))
    : 0;
  return (
    <View
      style={styles.header}
      onLayout={({ nativeEvent }) => {
        const header = nativeEvent.layout.width;
        setLayout((current) => ({ ...current, header }));
      }}
    >
      <View style={[styles.circle, edge]}>
        <GlassBackdrop radius={BUTTON / 2} appearance={appearance} />
        <HeaderButton
          symbol="close"
          label={closeLabel ?? t("Close preview")}
          dark={dark}
          onPress={onClose}
        />
      </View>
      <View
        style={styles.title}
        onLayout={({ nativeEvent }) => {
          const { x, width } = nativeEvent.layout;
          setLayout((current) => ({ ...current, slotX: x, slotWidth: width }));
        }}
      >
        <View
          style={[styles.titleLines, { transform: [{ translateX: shift }] }]}
          onLayout={({ nativeEvent }) => {
            const { width } = nativeEvent.layout;
            setLayout((current) => ({ ...current, width }));
          }}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[
              styles.titleText,
              { color: tokens.foreground, ...nativeTextStyle("title", { size: 17, weight: 600 }) },
            ]}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              numberOfLines={1}
              style={[
                styles.titleText,
                { color: tokens.mutedForeground, ...nativeTextStyle("time") },
              ]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {hasActions ? (
        <View style={[styles.capsule, edge]}>
          <GlassBackdrop radius={BUTTON / 2} appearance={appearance} />
          {versions}
          {onShowInConversation ? (
            <HeaderButton
              symbol="conversation"
              label={t("Show in conversation")}
              dark={dark}
              onPress={() => {
                onClose();
                onShowInConversation();
              }}
            />
          ) : null}
          {onDelete ? (
            <HeaderButton symbol="delete" label={t("Delete")} dark={dark} onPress={onDelete} />
          ) : null}
          {onShare ? (
            <HeaderButton
              symbol="share"
              label={shareLabel ?? t("Share")}
              dark={dark}
              onPress={onShare}
            />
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
    // The close circle sits where a conversation's back button does, so it stays put on open.
    paddingBottom: 6,
  },
  circle: { width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2 },
  capsule: { flexDirection: "row", height: BUTTON, borderRadius: BUTTON / 2 },
  title: { flex: 1, alignItems: "center" },
  titleLines: { maxWidth: "100%", alignItems: "center" },
  titleText: { textAlign: "center", maxWidth: "100%" },
  pressable: { borderRadius: BUTTON / 2, overflow: "hidden" },
  button: { width: BUTTON, height: BUTTON, alignItems: "center", justifyContent: "center" },
});
