import { radii } from "@tangow/ui-tokens";
import { useEffect, useState } from "react";
import { Alert, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { readMobileArtifactText } from "../../lib/artifact-open";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import type { LibraryEntry } from "../../lib/library";
import {
  libraryCardMeta,
  libraryFamily,
  libraryTarget,
  libraryTextPreview,
} from "../../lib/library";
import { native, useMobileTokens } from "../../lib/native";
import { nativeTextStyle } from "../../lib/typography";
import { useArtifactImage } from "../link-preview-card";
import { NativeSymbol } from "../native-symbol";

export const CARD_WIDTH = 148;
const PREVIEW_HEIGHT = 184;

/** The first lines of a text object. Nothing until they are read; a file that cannot be read shows none. */
function useTextPreview(entry: LibraryEntry, enabled: boolean): string {
  const [text, setText] = useState("");
  useEffect(() => {
    const target = libraryTarget(entry);
    if (!enabled || !target) return;
    let live = true;
    readMobileArtifactText(target, entry.id, entry.mimeType).then(
      (full) => live && setText(libraryTextPreview(full)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [enabled, entry]);
  return text;
}

/**
 * One object on a shelf. A widget is drawn as a static card, never loaded: its script runs only
 * when the viewer opens it.
 */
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
  const tokens = useMobileTokens();
  const family = libraryFamily(entry);
  const target = libraryTarget(entry) ?? { botId: "", spaceId: entry.spaceId };
  const image = useArtifactImage(target, family === "image" ? entry.id : undefined, entry.mimeType);
  const lines = useTextPreview(entry, family === "markdown" || family === "text");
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
      <View
        style={[
          styles.preview,
          { backgroundColor: tokens.secondary, borderColor: tokens.border },
          lines ? { backgroundColor: tokens.card, padding: 12 } : null,
        ]}
      >
        {family === "image" && image.uri && !image.failed ? (
          <Image
            source={{ uri: image.uri }}
            resizeMode="cover"
            onError={image.fail}
            style={StyleSheet.absoluteFill}
          />
        ) : lines ? (
          <Text style={[styles.lines, { color: tokens.mutedForeground }]}>{lines}</Text>
        ) : (
          <NativeSymbol
            ios={
              family === "widget" ? "square.grid.2x2" : family === "image" ? "photo" : "doc.text"
            }
            android={
              family === "widget"
                ? "apps-outline"
                : family === "image"
                  ? "image-outline"
                  : "document-text-outline"
            }
            size={30}
            color={tokens.mutedForeground}
          />
        )}
      </View>
      <Text numberOfLines={2} style={{ color: native.label, ...nativeTextStyle("title") }}>
        {entry.name}
      </Text>
      <Text numberOfLines={1} style={{ color: native.secondaryLabel, ...nativeTextStyle("meta") }}>
        {meta}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, gap: 2 },
  pressed: { opacity: 0.7 },
  preview: {
    width: CARD_WIDTH,
    height: PREVIEW_HEIGHT,
    borderRadius: radii.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  lines: { alignSelf: "stretch", fontSize: 9, lineHeight: 12 },
});
