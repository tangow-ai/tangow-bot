import { useRouter } from "expo-router";
import { FlatList, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground } from "../../components/ambient-background";
import { useInbox } from "../../components/home/inbox-provider";
import { PendingChatRow } from "../../components/home/rows";
import { createHomeStyles } from "../../components/home/styles";
import { useTabBarClearance } from "../../components/home/tab-bar";
import { NativeSymbol } from "../../components/native-symbol";
import { mobileTokens, resolveMobileAppearance } from "../../lib/appearance";
import { useI18n } from "../../lib/i18n";
import { userInitials } from "../../lib/inbox";
import { native, useThemedStyles } from "../../lib/native";
import { openMobileSpace } from "../../lib/open-space";
import { useProfilePhoto } from "../../lib/profile-photo";

export default function YourTurn() {
  const tokens = mobileTokens();
  const appearance = resolveMobileAppearance();
  const styles = useThemedStyles(createHomeStyles);
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const { pending, me, refreshing, refreshBots, spaceActionRef } = useInbox();
  const initials = userInitials(me?.name ?? "");
  const userImage = useProfilePhoto();

  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <View style={{ paddingTop: Math.max(insets.top, 20) }}>
        <Text accessibilityRole="header" style={styles.largeTitle}>
          {t("Your turn")}
        </Text>
      </View>
      <FlatList
        data={pending}
        keyExtractor={(row) => row.key}
        indicatorStyle={appearance === "dark" ? "white" : "black"}
        contentContainerStyle={[styles.list, { flexGrow: 1, paddingBottom: clearance }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refreshBots()}
            tintColor={native.secondaryLabel}
            colors={[tokens.mutedForeground]}
            progressBackgroundColor={tokens.muted}
          />
        }
        ListEmptyComponent={
          <View style={[styles.emptyCentered, styles.emptyRaised]}>
            <NativeSymbol
              ios="tray"
              android="file-tray-outline"
              size={32}
              color={tokens.mutedForeground}
            />
            <Text style={[styles.empty, { paddingTop: 0 }]}>{t("Nothing is waiting for you")}</Text>
          </View>
        }
        renderItem={({ item }) => (
          <PendingChatRow
            row={item}
            userId={me?.userId}
            userInitials={initials}
            userImage={userImage}
            onPress={() => {
              if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
              void openMobileSpace(item.spaceId, () =>
                router.push(
                  item.group
                    ? {
                        pathname: "/group-thread",
                        params: { groupId: item.group.id, name: item.group.name },
                      }
                    : {
                        pathname: "/thread",
                        params: { botId: item.bot.id, name: item.bot.name },
                      },
                ),
              );
            }}
          />
        )}
      />
    </View>
  );
}
