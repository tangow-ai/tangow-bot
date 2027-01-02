import type { YourTurnItem } from "@tangow/core";
import { RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground, ThreadScrollEdge } from "../../../components/ambient-background";
import { useInbox } from "../../../components/home/inbox-provider";
import {
  ServerUnreachable,
  ServerUnreachableLine,
} from "../../../components/home/server-unreachable";
import { createHomeStyles, TITLE_MAX_SCALE } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import { NativeSymbol } from "../../../components/native-symbol";
import { VoiceRoom } from "../../../components/voice-layer";
import { YourTurnFeed } from "../../../components/your-turn-feed";
import { mobileTokens } from "../../../lib/appearance";
import { useI18n } from "../../../lib/i18n";
import { native, useThemedStyles } from "../../../lib/native";
import { openMobileSpace } from "../../../lib/open-space";
import { openChat } from "../../../lib/tab-navigation";

export default function YourTurn() {
  const tokens = mobileTokens();
  const styles = useThemedStyles(createHomeStyles);
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const top = Math.max(insets.top, 20);
  const { pending, spaces, me, error, refreshing, refreshBots, loadBots, spaceActionRef } =
    useInbox();

  const open = (item: YourTurnItem) => {
    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    void openMobileSpace(item.spaceId, () =>
      openChat(
        item.groupId
          ? {
              pathname: "/group-thread",
              params: {
                groupId: item.groupId,
                name: item.groupName ?? "",
                messageId: item.entryId,
              },
            }
          : {
              pathname: "/thread",
              params: { botId: item.botId, name: item.botName, messageId: item.entryId },
            },
      ),
    );
  };

  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <YourTurnFeed
        items={pending}
        spaces={spaces}
        viewerUserId={me?.userId}
        header={
          <>
            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={TITLE_MAX_SCALE}
              style={[styles.largeTitle, { paddingBottom: 16 }]}
            >
              {t("Your turn")}
            </Text>
            <VoiceRoom />
            <ServerUnreachableLine gapBelow={20} />
          </>
        }
        topInset={top}
        bottomInset={clearance}
        onOpen={open}
        onAnswered={() => void loadBots()}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshBots()}
            progressViewOffset={top}
            tintColor={native.secondaryLabel}
            colors={[tokens.mutedForeground]}
            progressBackgroundColor={tokens.muted}
          />
        }
        empty={
          // Every account has a space, so none means nothing has loaded yet: an empty
          // state would claim nothing waits. Say why if the load failed, else show nothing.
          spaces.length === 0 ? (
            error ? (
              <Text style={styles.error}>{error}</Text>
            ) : null
          ) : (
            <View style={[styles.emptyCentered, styles.emptyRaised]}>
              <NativeSymbol
                ios="tray"
                android="file-tray-outline"
                size={32}
                color={tokens.mutedForeground}
              />
              <Text style={[styles.empty, { paddingTop: 0 }]}>{t("Nothing on your plate.")}</Text>
            </View>
          )
        }
      />
      {/* The list runs under the status bar and fades out beneath it, as on Home. */}
      <ThreadScrollEdge height={top + 24} />
      <ServerUnreachable />
    </View>
  );
}
