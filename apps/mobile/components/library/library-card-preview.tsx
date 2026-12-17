import {
  LIBRARY_PREVIEW_CHARS,
  libraryPreviewFamily,
  libraryPreviewLines,
  libraryPreviewTable,
  libraryPreviewText,
  libraryPreviewTitle,
} from "@tangow/core";
import { widgetPreviewPage } from "@tangow/core/widget";
import { radii, sizes, typography } from "@tangow/ui-tokens";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { readMobileArtifactHead } from "../../lib/artifact-open";
import type { LibraryEntry } from "../../lib/library";
import { libraryTarget } from "../../lib/library";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native";
import { nativeTextStyle } from "../../lib/typography";
import { useArtifactImage } from "../link-preview-card";
import { NativeSymbol } from "../native-symbol";
import { WidgetCardPage } from "./widget-card-page";

/** How much of a widget is read for its card, as on web: enough for a page and its styles. */
const WIDGET_READ_BYTES = 256 * 1024;

/** The start of a text object, read once its card is near the screen. Nothing if it cannot be read. */
function useHead(entry: LibraryEntry, enabled: boolean, bytes: number): string | null {
  const [text, setText] = useState<string | null>(null);
  // The list rebuilds its entries on each focus: their fields, not their identity, mean a new file.
  useEffect(() => {
    const target = libraryTarget(entry);
    if (!enabled || !target) return;
    let live = true;
    readMobileArtifactHead(target, entry.id, entry.mimeType, bytes).then(
      (head) => live && setText(head),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [enabled, bytes, entry.id, entry.botId, entry.groupId, entry.spaceId, entry.mimeType]);
  return text;
}

/** The edge of a sheet of paper: paperEdge, as a hairline and a soft lift in light, a line in dark. */
export function usePaperEdge() {
  const dark = useResolvedAppearance() === "dark";
  return {
    borderWidth: dark ? 1 : StyleSheet.hairlineWidth,
    borderColor: dark ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.18)",
    shadowColor: "#000",
    shadowOpacity: dark ? 0 : 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  } as const;
}

/** A sheet with no text of its own (a PDF, a name only) shows lines where text would be. */
const SKELETON = [92, 78, 86, 64, 40];

const previewText = nativeTextStyle("previewText");
const previewTitle = nativeTextStyle("previewTitle");

/**
 * What a card draws of its object, by family. A widget is read once its card is near the screen
 * and drawn as its page, scaled down, while the card is `live`; its code never runs, and a page
 * that only code draws keeps the icon tile.
 */
export function LibraryCardPreview({
  entry,
  visible,
  live,
}: {
  entry: LibraryEntry;
  visible: boolean;
  live: boolean;
}) {
  const tokens = useMobileTokens();
  const edge = usePaperEdge();
  const family = libraryPreviewFamily(entry);
  const kind = libraryPreviewText(entry);
  const widget = family === "widget";
  const text = useHead(
    entry,
    visible && (kind !== null || widget),
    widget ? WIDGET_READ_BYTES : LIBRARY_PREVIEW_CHARS,
  );
  // Parsed once per read: the list rebuilds its entries on each focus.
  const page = useMemo(
    () => (widget && text !== null ? widgetPreviewPage(text) : null),
    [widget, text],
  );
  const target = libraryTarget(entry);
  // A picture is fetched whole, so only once its card has been near the screen, like the text.
  const image = useArtifactImage(
    target ?? { botId: "", spaceId: entry.spaceId },
    family === "photo" && visible && target ? entry.id : undefined,
    entry.mimeType,
  );

  if (family === "photo") {
    return (
      <View style={[styles.sheet, edge, { backgroundColor: tokens.muted }]}>
        {image.uri && !image.failed ? (
          <Image
            source={{ uri: image.uri }}
            resizeMode="cover"
            onError={image.fail}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </View>
    );
  }
  if (family === "grid") {
    const table = kind === "csv" && text ? libraryPreviewTable(text) : null;
    if (!table) return <Tile glyph="tablecells" android="grid-outline" paper />;
    const row = (cells: string[], key: string, head?: boolean) => (
      <View key={key} style={[styles.row, { borderBottomColor: tokens.paperRule }]}>
        {cells.map((cell, index) => (
          <Text
            key={index}
            numberOfLines={1}
            style={[
              styles.cell,
              { color: head ? tokens.paperInk : tokens.paperText },
              head && styles.bold,
            ]}
          >
            {cell}
          </Text>
        ))}
      </View>
    );
    return (
      <View style={[styles.sheet, edge, styles.grid, { backgroundColor: tokens.paper }]}>
        {row(table.header, "head", true)}
        {table.rows.map((cells, index) => row(cells, String(index)))}
      </View>
    );
  }
  if (family === "paper") {
    const title = libraryPreviewTitle(entry.name, kind === "markdown" ? text : null);
    const lines = text ? libraryPreviewLines(text, title) : [];
    return (
      <View style={[styles.sheet, edge, styles.paper, { backgroundColor: tokens.paper }]}>
        <Text
          numberOfLines={3}
          style={[previewTitle, styles.paperTitle, { color: tokens.paperInk }]}
        >
          {title}
        </Text>
        {lines.length === 0
          ? SKELETON.map((width) => (
              <View
                key={width}
                style={[styles.skeleton, { width: `${width}%`, backgroundColor: tokens.paperRule }]}
              />
            ))
          : null}
        {lines.map((line, index) => (
          <Text
            key={index}
            numberOfLines={2}
            style={[
              previewText,
              { color: line.heading ? tokens.paperInk : tokens.paperText },
              line.heading && styles.paperHeading,
            ]}
          >
            {line.text}
          </Text>
        ))}
      </View>
    );
  }
  if (widget) {
    return (
      <Tile glyph="square.grid.2x2" android="apps-outline" label={entry.name}>
        {page !== null && live ? <WidgetCardPage html={page} /> : null}
      </Tile>
    );
  }
  return <Tile glyph="doc" android="document-outline" />;
}

function Tile({
  glyph,
  android,
  label,
  paper,
  children,
}: {
  glyph: string;
  android: ComponentProps<typeof NativeSymbol>["android"];
  label?: string;
  paper?: boolean;
  /** Drawn over the tile, which stays underneath until it has painted. */
  children?: ReactNode;
}) {
  const tokens = useMobileTokens();
  const edge = usePaperEdge();
  return (
    <View
      style={[
        styles.sheet,
        edge,
        styles.tile,
        { backgroundColor: paper ? tokens.paper : tokens.card },
      ]}
    >
      <NativeSymbol
        ios={glyph}
        android={android}
        size={26}
        color={paper ? tokens.paperText : tokens.mutedForeground}
      />
      {label ? (
        <Text
          numberOfLines={3}
          style={[nativeTextStyle("title"), styles.tileLabel, { color: tokens.foreground }]}
        >
          {label}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    width: sizes.libraryCard,
    height: sizes.libraryPreview,
    borderRadius: radii.card,
    overflow: "hidden",
  },
  paper: { paddingHorizontal: 14, paddingVertical: 16, gap: 4 },
  paperTitle: { marginBottom: 4 },
  paperHeading: { fontWeight: String(typography.previewTitle.weight) as "700", marginTop: 4 },
  skeleton: { height: 4, borderRadius: 2, marginVertical: 1 },
  grid: { paddingHorizontal: 10, paddingVertical: 12 },
  row: { flexDirection: "row", gap: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { flex: 1, fontSize: typography.previewText.size, lineHeight: 14 },
  bold: { fontWeight: "700" },
  tile: { alignItems: "center", justifyContent: "center", gap: 8, padding: 12 },
  tileLabel: { textAlign: "center" },
});
