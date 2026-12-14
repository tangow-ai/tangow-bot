import { radii, sizes } from "@tangow/ui-tokens";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import type { LibraryEntry } from "../../lib/library";
import { libraryCardMeta } from "../../lib/library";
import { native, useMobileTokens } from "../../lib/native";
import { nativeTextStyle } from "../../lib/typography";
import { NativeSymbol } from "../native-symbol";

export const CARD_WIDTH = sizes.libraryCard;
// Two lines of the name (20 each), then its meta (18) one point under.
const CAPTION_HEIGHT = 2 * 20 + 1 + 18;

/** Until the card draws what its object is: a sheet with the file glyph. */
function NeutralPreview() {
  const tokens = useMobileTokens();
  return (
    <View
      style={[
        styles.sheet,
        styles.neutral,
        { backgroundColor: tokens.card, borderColor: tokens.border },
      ]}
    >
      <NativeSymbol ios="doc" android="document-outline" size={26} color={tokens.mutedForeground} />
    </View>
  );
}

/** One object on a shelf. */
export function LibraryCard({
  entry,
  onOpen,
  onShowInConversation,
}: {
  entry: LibraryEntry;
  onOpen: () => void;
  onShowInConversation: () => void;
}) {
  const { t } = useI18n();
  const meta = libraryCardMeta(entry, {
    versions: (count) => t("{count} versions", { count }),
    date: (iso) =>
      new Date(iso).toLocaleDateString(dateLocaleForUi(), { day: "numeric", month: "short" }),
  });
  const show = t("Show in conversation");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.name}, ${meta}`}
      accessibilityActions={[{ name: "show", label: show }]}
      onAccessibilityAction={onShowInConversation}
      onPress={onOpen}
      onLongPress={() =>
        Alert.alert(entry.name, undefined, [
          { text: show, onPress: onShowInConversation },
          { text: t("Cancel"), style: "cancel" },
        ])
      }
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <NeutralPreview />
      <View style={styles.caption}>
        <Text numberOfLines={2} style={[styles.name, { color: native.label }]}>
          {entry.name}
        </Text>
        <Text numberOfLines={1} style={[styles.meta, { color: native.secondaryLabel }]}>
          {meta}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH },
  // The same press as Home's rows.
  pressed: { opacity: 0.55 },
  sheet: { width: CARD_WIDTH, height: sizes.libraryPreview, borderRadius: radii.card },
  neutral: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  // The name and its meta are one block that always has the height of a two-line name, so the
  // cards of a row line up and the meta stays right under a short name.
  caption: { marginTop: 10, minHeight: CAPTION_HEIGHT },
  name: nativeTextStyle("title"),
  meta: { ...nativeTextStyle("meta"), marginTop: 1 },
});
