import { radii, sizes } from "@tangow/ui-tokens";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import type { LibraryEntry } from "../../lib/library";
import { libraryCardMeta } from "../../lib/library";
import { native, useMobileTokens } from "../../lib/native";
import { nativeTextStyle } from "../../lib/typography";
import { LibraryCardPreview, usePaperEdge } from "./library-card-preview";

export const CARD_WIDTH = sizes.libraryCard;

/** The pile behind a card with several versions: two sheets, slightly turned. */
function Pile() {
  const tokens = useMobileTokens();
  const edge = usePaperEdge();
  // Behind the card the sheets must still read on a dark screen.
  const dark = edge.shadowOpacity === 0;
  const sheet = [
    styles.sheet,
    edge,
    { backgroundColor: tokens.card, ...(dark ? { borderColor: "rgba(255,255,255,0.22)" } : null) },
  ];
  return (
    <>
      <View
        style={[
          ...sheet,
          { transform: [{ translateX: -3 }, { translateY: 2 }, { rotate: "-4deg" }] },
        ]}
      />
      <View
        style={[
          ...sheet,
          { transform: [{ translateX: 3 }, { translateY: 1 }, { rotate: "3deg" }] },
        ]}
      />
    </>
  );
}

/** One object on a shelf, drawn by what it is. `visible` lets a text object read its first lines. */
export function LibraryCard({
  entry,
  visible,
  onOpen,
  onShowInConversation,
}: {
  entry: LibraryEntry;
  visible: boolean;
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
      <View>
        {entry.versions > 1 ? <Pile /> : null}
        <LibraryCardPreview entry={entry} visible={visible} />
      </View>
      <Text numberOfLines={2} style={[styles.name, { color: native.label }]}>
        {entry.name}
      </Text>
      <Text numberOfLines={1} style={[styles.meta, { color: native.secondaryLabel }]}>
        {meta}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH },
  pressed: { transform: [{ scale: 0.97 }] },
  sheet: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.card,
  },
  // Two lines are always reserved, so the cards of a row line up.
  name: { ...nativeTextStyle("title", { size: 15 }), marginTop: 10, minHeight: 40 },
  meta: { ...nativeTextStyle("meta"), marginTop: 1 },
});
