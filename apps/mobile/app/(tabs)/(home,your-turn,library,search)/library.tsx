import type { StackImage } from "@tangow/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground, ThreadScrollEdge } from "../../../components/ambient-background";
import { useInbox } from "../../../components/home/inbox-provider";
import { createHomeStyles } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import { CARD_WIDTH, LibraryCard } from "../../../components/library/library-card";
import { useLibrary } from "../../../components/library/use-library";
import { MarkdownArtifactPreview } from "../../../components/markdown-artifact-preview";
import { NativeMenu } from "../../../components/native-menu";
import { NativeSymbol } from "../../../components/native-symbol";
import { WidgetViewer } from "../../../components/widget-card";
import { mobileTokens } from "../../../lib/appearance";
import { openMobileArtifact } from "../../../lib/artifact-open";
import { useI18n } from "../../../lib/i18n";
import { IMAGE_VIEWER_HREF, setImageViewerPayload } from "../../../lib/image-viewer";
import type { LibraryEntry, LibraryItem } from "../../../lib/library";
import { ALL_SPACES, libraryFamily, libraryTarget } from "../../../lib/library";
import { native, useThemedStyles } from "../../../lib/native";
import { openMobileSpace } from "../../../lib/open-space";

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
  const [opened, setOpened] = useState<LibraryEntry | null>(null);

  const open = (entry: LibraryEntry) => {
    const target = libraryTarget(entry);
    if (!target) return;
    const family = libraryFamily(entry);
    if (family === "image") {
      setImageViewerPayload({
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
      });
      router.push(IMAGE_VIEWER_HREF);
    } else if (family === "widget" || family === "markdown") {
      setOpened(entry);
    } else {
      void openMobileArtifact(target, entry.id, entry.name, entry.mimeType).catch((err) =>
        Alert.alert(t("Could not open file"), err instanceof Error ? err.message : t("Try again.")),
      );
    }
  };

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

  const renderItem = ({ item, index }: { item: LibraryItem; index: number }) => {
    if (item.type === "space") return <Text style={spaceHeading(styles)}>{item.name}</Text>;
    if (item.type === "title") {
      return (
        <Text
          style={[
            styles.sectionHeading,
            // Right under its space's name, a shelf's title stays with it.
            view.status === "ready" && view.items[index - 1]?.type === "space"
              ? styles.sectionUnderSpace
              : null,
          ]}
        >
          {item.title}
        </Text>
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
    return (
      <FlatList<LibraryEntry>
        horizontal
        data={item.entries}
        keyExtractor={(entry) => entry.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, gap: 14, paddingTop: 6 }}
        snapToInterval={CARD_WIDTH + 14}
        decelerationRate="fast"
        renderItem={({ item: entry }) => (
          <LibraryCard
            entry={entry}
            onOpen={() => open(entry)}
            onShowInConversation={() => showInConversation(entry)}
          />
        )}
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
        ListHeaderComponent={<View style={{ paddingTop: top }}>{header}</View>}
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
            <View style={[styles.emptyCentered, styles.emptyRaised]}>
              <NativeSymbol
                ios="books.vertical"
                android="library-outline"
                size={32}
                color={tokens.mutedForeground}
              />
              <Text style={[styles.empty, { paddingTop: 0, paddingHorizontal: 40 }]}>
                {t("What your bots prepare for you will show up here.")}
              </Text>
            </View>
          )
        }
      />
      {/* The list runs under the status bar and fades out beneath it, as on Home. */}
      <ThreadScrollEdge height={top + 24} />
      {opened && libraryTarget(opened) ? (
        opened.isWidget ? (
          <WidgetViewer
            target={libraryTarget(opened)!}
            artifactId={opened.id}
            title={opened.name}
            onClose={() => setOpened(null)}
          />
        ) : (
          <MarkdownArtifactPreview
            threadTarget={libraryTarget(opened)!}
            target={{ artifactId: opened.id, name: opened.name, mimeType: opened.mimeType }}
            onClose={() => setOpened(null)}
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
