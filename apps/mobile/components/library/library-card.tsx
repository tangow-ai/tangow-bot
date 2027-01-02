import { radii, sizes } from "@tangow/ui-tokens";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import type { HomeCard } from "../../lib/home-widgets";
import { homeCardTitle } from "../../lib/home-widgets";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import type { LibraryEntry } from "../../lib/library";
import { libraryCardMeta } from "../../lib/library";
import { native, useMobileTokens } from "../../lib/native";
import { nativeTextStyle } from "../../lib/typography";
import { HomeWidgetPreview } from "../home-widget-preview";
import { LibraryCardPreview, usePaperEdge } from "./library-card-preview";

export const CARD_WIDTH = sizes.libraryCard;
export const SHELF_GAP = 14;
export const HOME_CARD_WIDTH = 2 * CARD_WIDTH + SHELF_GAP;
// Two lines of the name (20 each), then its meta (18) one point under.
const CAPTION_HEIGHT = 2 * 20 + 1 + 18;

/** The pile behind a card with several versions: two sheets, slightly turned. */
function Pile({ home }: { home: boolean }) {
  const tokens = useMobileTokens();
  const edge = usePaperEdge();
  const sheet = [
    styles.sheet,
    home && { borderRadius: radii.mobileGroup },
    edge,
    { backgroundColor: tokens.card },
  ];
  return (
    <>
      <View
        style={[
          ...sheet,
          { transform: [{ translateX: -1 }, { translateY: 2 }, { rotate: "-2deg" }] },
        ]}
      />
      <View
        style={[
          ...sheet,
          { transform: [{ translateX: 1 }, { translateY: 1 }, { rotate: "1.5deg" }] },
        ]}
      />
    </>
  );
}

/**
 * One object on a shelf, drawn by what it is. `visible` lets an object read its first lines;
 * `live`, true only while the card is near the screen, lets a widget draw its page.
 */
export function LibraryCard({
  entry,
  visible,
  live,
  onOpen,
  onShowInConversation,
}: {
  entry: LibraryEntry | HomeCard;
  visible: boolean;
  live: boolean;
  onOpen: () => void;
  onShowInConversation?: () => void;
}) {
  const { t } = useI18n();
  const home = "isDefault" in entry;
  const name = home ? homeCardTitle(entry) : entry.name;
  const versions = (count: number) => t("{count} versions", { count });
  const meta = home
    ? [entry.shown && t("Shown"), entry.versions.length > 1 && versions(entry.versions.length)]
        .filter(Boolean)
        .join(" · ") || entry.botName
    : libraryCardMeta(entry, {
        versions,
        date: (iso) =>
          new Date(iso).toLocaleDateString(dateLocaleForUi(), { day: "numeric", month: "short" }),
      });
  const show = t("Show in conversation");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={meta ? `${name}, ${meta}` : name}
      accessibilityActions={onShowInConversation ? [{ name: "show", label: show }] : undefined}
      onAccessibilityAction={onShowInConversation}
      onPress={onOpen}
      onLongPress={
        onShowInConversation &&
        (() =>
          Alert.alert(name, undefined, [
            { text: show, onPress: onShowInConversation },
            { text: t("Cancel"), style: "cancel" },
          ]))
      }
      style={({ pressed }) => [home ? styles.home : styles.card, pressed && styles.pressed]}
    >
      <View>
        {entry.versions.length > 1 ? <Pile home={home} /> : null}
        {home ? (
          <HomeWidgetPreview html={entry.html} live={live} />
        ) : (
          <LibraryCardPreview entry={entry} visible={visible} live={live} />
        )}
      </View>
      <View style={[styles.caption, !home && styles.twoLines]}>
        <Text numberOfLines={2} style={[styles.name, { color: native.label }]}>
          {name}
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
  home: { width: HOME_CARD_WIDTH },
  // The same press as Home's rows.
  pressed: { opacity: 0.55 },
  sheet: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.card,
  },
  // The name and its meta are one block that always has the height of a two-line name, so the
  // cards of a row line up and the meta stays right under a short name.
  caption: { marginTop: 10 },
  twoLines: { minHeight: CAPTION_HEIGHT },
  name: nativeTextStyle("title"),
  meta: { ...nativeTextStyle("meta"), marginTop: 1 },
});
