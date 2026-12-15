import { sizes } from "@tangow/ui-tokens";
import { useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import type { ViewToken } from "react-native";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground, ThreadScrollEdge } from "../../../components/ambient-background";
import { useInbox } from "../../../components/home/inbox-provider";
import { createHomeStyles } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import { CARD_WIDTH, LibraryCard } from "../../../components/library/library-card";
import { useLibrary } from "../../../components/library/use-library";
import { NativeMenu } from "../../../components/native-menu";
import { NativeSymbol } from "../../../components/native-symbol";
import { SectionIcon } from "../../../components/section-icon";
import { mobileTokens } from "../../../lib/appearance";
import { useI18n } from "../../../lib/i18n";
import type { LibraryEntry, LibraryItem } from "../../../lib/library";
import { ALL_SPACES } from "../../../lib/library";
import { native, useThemedStyles } from "../../../lib/native";
import { openMobileSpace } from "../../../lib/open-space";
import { nativeTextStyle } from "../../../lib/typography";

const SHELF_GAP = 14;
const VIEWABLE = { itemVisiblePercentThreshold: 1 };

/** One shelf. A card reads its first lines only once it has been on screen. */
function Shelf({
  entries,
  onOpen,
}: {
  entries: LibraryEntry[];
  onOpen: (entry: LibraryEntry) => void;
}) {
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) =>
    setSeen((before) => {
      const keys = viewableItems.map((token) => String(token.key));
      return keys.every((key) => before.has(key)) ? before : new Set([...before, ...keys]);
    }),
  ).current;
  const render = useCallback(
    ({ item }: { item: LibraryEntry }) => (
      <LibraryCard
        entry={item}
        visible={seen.has(item.id)}
        onOpen={() => onOpen(item)}
        onShowInConversation={() => onOpen(item)}
      />
    ),
    [seen, onOpen],
  );
  return (
    <FlatList<LibraryEntry>
      horizontal
      data={entries}
      extraData={seen}
      keyExtractor={(entry) => entry.id}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: SHELF_GAP, paddingTop: 12 }}
      snapToInterval={CARD_WIDTH + SHELF_GAP}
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
  const { spaces, spaceActionRef } = useInbox();
  const { filter, choose, view, refreshing, refresh, retry } = useLibrary();

  const showInConversation = (entry: LibraryEntry) => {
    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    void openMobileSpace(entry.spaceId, () =>
      router.push(
        entry.groupId
          ? {
              pathname: "/group-thread",
              params: {
                groupId: entry.groupId,
                name:
                  spaces
                    .find((space) => space.id === entry.spaceId)
                    ?.groups.find((group) => group.id === entry.groupId)?.name ?? "",
                messageId: entry.messageId,
              },
            }
          : {
              pathname: "/thread",
              params: {
                botId: entry.botId ?? "",
                name: entry.botName ?? "",
                messageId: entry.messageId,
              },
            },
      ),
    );
  };

  const title = (
    <Text accessibilityRole="header" style={styles.largeTitle}>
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

  const renderItem = ({ item }: { item: LibraryItem }) => {
    if (item.type === "space") return <Text style={spaceHeading(styles)}>{item.name}</Text>;
    if (item.type === "title") {
      return (
        <View style={shelfHeader}>
          {item.icon ? <SectionIcon id={item.icon} size={sizes.libraryShelfIcon} /> : null}
          <Text accessibilityRole="header" style={[shelfTitle, { color: native.label }]}>
            {item.title}
          </Text>
          <Text style={[shelfCount, { color: native.secondaryLabel }]}>{item.count}</Text>
        </View>
      );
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
    return <Shelf entries={item.entries} onOpen={showInConversation} />;
  };

  const items = view.status === "ready" ? view.items : [];
  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <FlatList<LibraryItem>
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        ListHeaderComponent={<View style={{ paddingTop: top }}>{header}</View>}
        windowSize={5}
        contentContainerStyle={[styles.list, { paddingBottom: clearance }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            progressViewOffset={top}
            tintColor={native.secondaryLabel}
            colors={[tokens.mutedForeground]}
            progressBackgroundColor={tokens.muted}
          />
        }
        ListEmptyComponent={
          view.status === "loading" ? (
            <ActivityIndicator color={native.secondaryLabel} style={{ marginTop: 48 }} />
          ) : view.status === "error" ? (
            <View style={[styles.emptyCentered, styles.emptyRaised]}>
              <Text style={[styles.empty, { paddingTop: 0 }]}>
                {t("Could not load the library")}
              </Text>
              <Pressable accessibilityRole="button" onPress={() => void refresh()}>
                <Text style={{ color: native.label, fontWeight: "600" }}>{t("Retry")}</Text>
              </Pressable>
            </View>
          ) : (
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
