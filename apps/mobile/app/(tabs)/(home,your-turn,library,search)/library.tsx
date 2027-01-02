import type { HomeWidgetLibrary } from "@tangow/contracts";
import type { StackImage } from "@tangow/core";
import { sizes } from "@tangow/ui-tokens";
import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import type { ViewToken } from "react-native";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground, ThreadScrollEdge } from "../../../components/ambient-background";
import { useInbox } from "../../../components/home/inbox-provider";
import { ServerUnreachable } from "../../../components/home/server-unreachable";
import { createHomeStyles, TITLE_MAX_SCALE } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import { HomeWidgetViewer, useWidgetConversation } from "../../../components/home-widget-viewer";
import {
  CARD_WIDTH,
  HOME_CARD_WIDTH,
  LibraryCard,
  SHELF_GAP,
} from "../../../components/library/library-card";
import { useLibrary } from "../../../components/library/use-library";
import {
  LibraryVersionMenu,
  libraryVersionOptions,
} from "../../../components/library/version-menu";
import { WidgetIdeas } from "../../../components/library/widget-ideas";
import { LoadFailure } from "../../../components/load-failure";
import { MarkdownArtifactPreview } from "../../../components/markdown-artifact-preview";
import { NativeMenu } from "../../../components/native-menu";
import { NativeSymbol } from "../../../components/native-symbol";
import { SectionIcon } from "../../../components/section-icon";
import { ViewerHeaderIcon } from "../../../components/viewer-header";
import { VoiceRoom } from "../../../components/voice-layer";
import { WidgetArtifactViewer } from "../../../components/widget-card";
import { requestHomeWidget } from "../../../lib/api";
import { mobileTokens } from "../../../lib/appearance";
import { openMobileArtifact } from "../../../lib/artifact-open";
import { failureText } from "../../../lib/failure-text";
import type { HomeCard } from "../../../lib/home-widgets";
import { useI18n } from "../../../lib/i18n";
import type { ImageViewerPayload } from "../../../lib/image-viewer";
import { IMAGE_VIEWER_HREF, setImageViewerPayload } from "../../../lib/image-viewer";
import type { LibraryEntry, LibraryItem } from "../../../lib/library";
import { ALL_SPACES, libraryTarget, libraryVersion, libraryViewer } from "../../../lib/library";
import { native, useThemedStyles } from "../../../lib/native";
import { nativeTextStyle } from "../../../lib/typography";

const VIEWABLE = { itemVisiblePercentThreshold: 1 };
/** How far past the cards on screen a card still counts as near: one card on each side. */
const NEAR_CARDS = 1;
/** And past the rows on screen: one row, so a shelf goes live as its title scrolls in. */
const NEAR_ROWS = 1;

type Viewable = { first: number; last: number } | null;

/** The first and last index a list has on screen. */
function viewableRange(tokens: ViewToken[]): Viewable {
  const indices = tokens.flatMap((token) => (token.index === null ? [] : [token.index]));
  return indices.length === 0 ? null : { first: Math.min(...indices), last: Math.max(...indices) };
}

function isNear(range: Viewable, index: number, margin: number): boolean {
  return range !== null && index >= range.first - margin && index <= range.last + margin;
}

function sameRange(before: Viewable, after: Viewable): Viewable {
  return before?.first === after?.first && before?.last === after?.last ? before : after;
}

/**
 * One shelf. A card reads its first lines once it has been on screen, and draws a widget only
 * while it is near the screen now: `near` says the shelf is, the shelf's own scroll says the card.
 */
function Shelf({
  entries,
  near,
  onOpen,
  onShow,
}: {
  entries: (LibraryEntry | HomeCard)[];
  near: boolean;
  onOpen: (entry: LibraryEntry | HomeCard) => void;
  onShow: (entry: LibraryEntry) => void;
}) {
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [range, setRange] = useState<Viewable>(null);
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    setSeen((before) => {
      const keys = viewableItems.map((token) => String(token.key));
      return keys.every((key) => before.has(key)) ? before : new Set([...before, ...keys]);
    });
    setRange((before) => sameRange(before, viewableRange(viewableItems)));
  }).current;
  const render = useCallback(
    ({ item, index }: { item: LibraryEntry | HomeCard; index: number }) => (
      <LibraryCard
        entry={item}
        visible={seen.has(item.id)}
        live={near && isNear(range, index, NEAR_CARDS)}
        onOpen={() => onOpen(item)}
        onShowInConversation={"isDefault" in item ? undefined : () => onShow(item)}
      />
    ),
    [seen, range, near, onOpen, onShow],
  );
  return (
    <FlatList<LibraryEntry | HomeCard>
      horizontal
      data={entries}
      extraData={render}
      keyExtractor={(entry) => entry.id}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: SHELF_GAP, paddingTop: 12 }}
      snapToInterval={
        (entries[0] && "isDefault" in entries[0] ? HOME_CARD_WIDTH : CARD_WIDTH) + SHELF_GAP
      }
      decelerationRate="fast"
      viewabilityConfig={VIEWABLE}
      onViewableItemsChanged={onViewable}
      renderItem={render}
    />
  );
}

export default function LibraryTab() {
  const tokens = mobileTokens();
  const styles = useThemedStyles(createHomeStyles);
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const top = Math.max(insets.top, 20);
  const { spaces, spaceActionRef, unreachable } = useInbox();
  const { filter, choose, view, refreshing, refresh, retry } = useLibrary();

  // The pile opened, and which of its versions is on screen.
  const [opened, setOpened] = useState<{ pile: LibraryEntry; shown: string } | null>(null);

  /** What the image viewer opens for one version of a pile, with the picker for the others. */
  const imagePayload = (pile: LibraryEntry, shown: string): ImageViewerPayload | null => {
    const entry = libraryVersion(pile, shown);
    const target = libraryTarget(entry);
    if (!target) return null;
    return {
      images: [
        {
          // The viewer keys its pages by it and shows nothing of it.
          messageId: entry.messageId as StackImage["messageId"],
          artifactId: entry.id,
          mimeType: entry.mimeType,
          name: entry.name,
          ts: entry.createdAt,
        },
      ],
      author: entry.botName ?? t("Bot"),
      target,
      onShowInConversation: () => showInConversation(entry),
      versions:
        pile.versions.length > 1
          ? {
              menu: (trigger, onPick) => (
                <LibraryVersionMenu
                  entry={pile}
                  shown={shown}
                  round
                  onSelect={(id) => {
                    const next = imagePayload(pile, id);
                    if (next) onPick(next);
                  }}
                >
                  {trigger}
                </LibraryVersionMenu>
              ),
            }
          : undefined,
    };
  };

  const [widgetId, setWidgetId] = useState<string | null>(null);
  const open = (entry: LibraryEntry | HomeCard) => {
    if ("isDefault" in entry) {
      setWidgetId(entry.id);
      return;
    }
    const target = libraryTarget(entry);
    if (!target) return;
    const viewer = libraryViewer(entry);
    if (viewer === "image") {
      const payload = imagePayload(entry, entry.id);
      if (!payload) return;
      setImageViewerPayload(payload);
      router.push(IMAGE_VIEWER_HREF);
    } else if (viewer === "file") {
      const openFile = (version: LibraryEntry) =>
        void openMobileArtifact(target, version.id, version.name, version.mimeType).catch((err) =>
          Alert.alert(t("Could not open file"), failureText(err, t("Try again."))),
        );
      // A file opens in the system's share sheet, which has no room for the action: offer it first.
      Alert.alert(entry.name, undefined, [
        { text: t("Open"), onPress: () => openFile(entry) },
        // Android shows three alert buttons at most, so it keeps opening the newest version.
        ...(entry.versions.length > 1 && Platform.OS === "ios"
          ? [
              {
                text: t("Versions"),
                onPress: () =>
                  Alert.alert(entry.name, undefined, [
                    ...libraryVersionOptions(entry, t).map(({ value, label }) => ({
                      text: label,
                      onPress: () => openFile(libraryVersion(entry, value)),
                    })),
                    { text: t("Cancel"), style: "cancel" as const },
                  ]),
              },
            ]
          : []),
        { text: t("Show in conversation"), onPress: () => showInConversation(entry) },
        { text: t("Cancel"), style: "cancel" },
      ]);
    } else {
      setOpened({ pile: entry, shown: entry.id });
    }
  };

  const shown = opened ? libraryVersion(opened.pile, opened.shown) : null;
  const versionMenu =
    opened && opened.pile.versions.length > 1 ? (
      <LibraryVersionMenu
        entry={opened.pile}
        shown={opened.shown}
        round
        onSelect={(id) => setOpened({ pile: opened.pile, shown: id })}
      >
        <ViewerHeaderIcon symbol="versions" />
      </LibraryVersionMenu>
    ) : null;

  const openConversation = useWidgetConversation();
  const showInConversation = (entry: LibraryEntry) => {
    const target = libraryTarget(entry);
    if (target)
      openConversation({
        target: { ...target, spaceId: entry.spaceId },
        messageId: entry.messageId,
      });
  };

  const [sending, setSending] = useState(false);
  async function createWidget(primary: NonNullable<HomeWidgetLibrary["primaryBot"]>) {
    if (sending || spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    setSending(true);
    try {
      await requestHomeWidget(primary);
      openConversation({ target: primary });
    } catch {
      Alert.alert(t("Argh, your message didn't send"), t("Try again."));
    } finally {
      setSending(false);
    }
  }

  const title = (
    <Text
      accessibilityRole="header"
      maxFontSizeMultiplier={TITLE_MAX_SCALE}
      style={styles.largeTitle}
    >
      {t("Library")}
    </Text>
  );
  const header =
    spaces.length > 1 ? (
      <NativeMenu
        compact
        title={t("Library")}
        accessibilityLabel={t("Library")}
        accessibilityValue={
          filter === ALL_SPACES
            ? t("All spaces")
            : (spaces.find((space) => space.id === filter)?.name ?? "")
        }
        options={[
          { value: ALL_SPACES, label: t("All spaces") },
          ...spaces.map((space) => ({ value: space.id, label: space.name })),
        ]}
        selected={filter}
        onSelect={choose}
        style={{ flexDirection: "row", alignItems: "center", paddingRight: 16 }}
      >
        {title}
        <NativeSymbol
          ios="chevron.down"
          android="chevron-down"
          size={16}
          color={tokens.mutedForeground}
        />
      </NativeMenu>
    ) : (
      title
    );

  const [rows, setRows] = useState<Viewable>(null);
  const onViewableRows = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) =>
    setRows((before) => sameRange(before, viewableRange(viewableItems))),
  ).current;

  const renderItem = ({ item, index }: { item: LibraryItem; index: number }) => {
    if (item.type === "space") return <Text style={spaceHeading(styles)}>{item.name}</Text>;
    if (item.type === "title") {
      const primary = item.primary;
      return (
        <View style={shelfHeader}>
          {item.icon ? <SectionIcon id={item.icon} size={sizes.libraryShelfIcon} /> : null}
          <Text accessibilityRole="header" style={[shelfTitle, { color: native.label }]}>
            {item.title}
          </Text>
          {item.count > 0 ? (
            <Text style={[shelfCount, { color: native.secondaryLabel }]}>{item.count}</Text>
          ) : null}
          {primary ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("New widget")}
              disabled={sending}
              onPress={() => void createWidget(primary)}
              style={{
                marginStart: "auto",
                width: sizes.mobileStack,
                height: sizes.mobileStack,
                marginVertical: -sizes.linkIconInset,
                marginEnd: -sizes.linkIconInset,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {sending ? (
                <ActivityIndicator />
              ) : (
                <NativeSymbol
                  ios="plus"
                  android="add"
                  size={sizes.stack}
                  color={tokens.foreground}
                />
              )}
            </Pressable>
          ) : null}
        </View>
      );
    }
    if (item.type === "ideas") {
      return <WidgetIdeas primary={item.primary} near={isNear(rows, index, NEAR_ROWS)} />;
    }
    if (item.type === "retry") {
      return (
        <View style={retryRow}>
          <Text style={[styles.error, { flex: 1, paddingBottom: 0 }]}>
            {t("Could not load {name}", { name: item.name })}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => retry(item.spaceId)}
            style={{ paddingVertical: 12 }}
          >
            <Text style={{ color: native.label, fontWeight: "600" }}>{t("Retry")}</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <Shelf
        entries={item.entries}
        near={isNear(rows, index, NEAR_ROWS)}
        onOpen={open}
        onShow={showInConversation}
      />
    );
  };

  const items = view.status === "ready" ? view.items : [];
  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <FlatList<LibraryItem>
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        extraData={rows}
        viewabilityConfig={VIEWABLE}
        onViewableItemsChanged={onViewableRows}
        ListHeaderComponent={
          <View style={{ paddingTop: top }}>
            {header}
            <VoiceRoom />
          </View>
        }
        windowSize={5}
        contentContainerStyle={[styles.list, { paddingBottom: clearance }]}
        refreshControl={
          <RefreshControl
            // On a failed library the button shows the wait instead.
            refreshing={refreshing && view.status !== "error"}
            onRefresh={() => void refresh()}
            progressViewOffset={top}
            tintColor={native.secondaryLabel}
            colors={[tokens.mutedForeground]}
            progressBackgroundColor={tokens.muted}
          />
        }
        ListEmptyComponent={
          view.status === "loading" ? (
            unreachable && spaces.length === 0 ? null : (
              <ActivityIndicator color={native.secondaryLabel} style={{ marginTop: 48 }} />
            )
          ) : view.status === "error" ? null : (
            <View style={emptyState}>
              <View style={[emptyIcon, { backgroundColor: tokens.muted }]}>
                <NativeSymbol
                  ios="books.vertical"
                  android="library-outline"
                  size={28}
                  color={tokens.mutedForeground}
                />
              </View>
              <Text style={[emptyText, { color: native.secondaryLabel }]}>
                {t("What your bots prepare for you will show up here.")}
              </Text>
            </View>
          )
        }
      />
      {/* The list runs under the status bar and fades out beneath it, as on Home. */}
      <ThreadScrollEdge height={top + 24} />
      <ServerUnreachable />
      {view.status === "error" ? (
        <LoadFailure
          sentence={t(unreachable ? "Oh no, can't reach the server" : "Could not load the library")}
          busy={refreshing}
          onRetry={() => void refresh()}
          bottomInset={clearance}
        />
      ) : null}
      {widgetId ? <HomeWidgetViewer id={widgetId} onClose={() => setWidgetId(null)} /> : null}
      {shown && libraryTarget(shown) ? (
        shown.isWidget ? (
          <WidgetArtifactViewer
            target={libraryTarget(shown)!}
            artifactId={shown.id}
            title={shown.name}
            onClose={() => setOpened(null)}
            onShowInConversation={() => showInConversation(shown)}
            headerAccessory={versionMenu}
          />
        ) : (
          <MarkdownArtifactPreview
            threadTarget={libraryTarget(shown)!}
            target={{ artifactId: shown.id, name: shown.name, mimeType: shown.mimeType }}
            onClose={() => setOpened(null)}
            onShowInConversation={() => showInConversation(shown)}
            headerAccessory={versionMenu}
          />
        )
      ) : null}
    </View>
  );
}

const retryRow = {
  flexDirection: "row",
  alignItems: "center",
  gap: 12,
  paddingHorizontal: 16,
  paddingTop: 12,
} as const;

function spaceHeading(styles: ReturnType<typeof createHomeStyles>) {
  return [styles.spaceTitle, { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 8 }];
}

const shelfHeader = {
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  paddingHorizontal: 16,
  paddingTop: 24,
} as const;
const shelfTitle = nativeTextStyle("shelfTitle");
const shelfCount = { ...nativeTextStyle("working"), fontVariant: ["tabular-nums" as const] };
const emptyState = {
  alignItems: "center",
  gap: 14,
  paddingTop: 72,
  paddingHorizontal: 40,
} as const;
const emptyIcon = {
  width: 64,
  height: 64,
  borderRadius: 32,
  alignItems: "center",
  justifyContent: "center",
} as const;
const emptyText = { fontSize: 17, lineHeight: 24, textAlign: "center", maxWidth: 260 } as const;
