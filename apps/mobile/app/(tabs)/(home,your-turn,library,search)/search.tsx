import type { SearchHit } from "@tangow/contracts";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Keyboard, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground } from "../../../components/ambient-background";
import { useInbox } from "../../../components/home/inbox-provider";
import { SearchRow } from "../../../components/home/rows";
import { createHomeStyles } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import { LoadFailureLine } from "../../../components/load-failure";
import { NativeSymbol } from "../../../components/native-symbol";
import { mobileTokens, resolveMobileAppearance } from "../../../lib/appearance";
import { useI18n } from "../../../lib/i18n";
import { useThemedStyles } from "../../../lib/native";
import { querySpaceSearch } from "../../../lib/search";
import { mobileSearchDestination } from "../../../lib/search-destination";
import { sharedWithMe } from "../../../lib/shared-bot";

export default function SearchTab() {
  const tokens = mobileTokens();
  const appearance = resolveMobileAppearance();
  const styles = useThemedStyles(createHomeStyles);
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const { bots } = useInbox();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(useCallback(() => () => Keyboard.dismiss(), []));

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setFailed(false);
      setLoading(false);
      return;
    }
    const abort = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      void querySpaceSearch(trimmed)
        .then((found) => {
          if (abort.signal.aborted) return;
          setHits(found);
          setFailed(false);
        })
        .catch(() => {
          if (abort.signal.aborted) return;
          setHits([]);
          setFailed(true);
        })
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [query, attempt]);

  return (
    <View style={styles.screen}>
      <AmbientBackground />
      <View style={{ paddingTop: Math.max(insets.top, 20) }}>
        <Text accessibilityRole="header" style={styles.largeTitle}>
          {t("Search")}
        </Text>
        <View style={styles.searchField}>
          <NativeSymbol
            ios="magnifyingglass"
            android="search"
            size={17}
            color={tokens.mutedForeground}
          />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder={t("Search")}
            placeholderTextColor={tokens.mutedForeground}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            keyboardAppearance={appearance}
            clearButtonMode="while-editing"
            style={styles.searchInput}
          />
        </View>
      </View>
      <FlatList<SearchHit>
        data={hits}
        keyExtractor={(hit) =>
          `${hit.kind}-${hit.botId ?? hit.groupId}-${hit.messageId ?? hit.artifactId ?? hit.routineId ?? hit.url}`
        }
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        indicatorStyle={appearance === "dark" ? "white" : "black"}
        contentContainerStyle={[styles.list, { paddingBottom: clearance }]}
        ListEmptyComponent={
          failed ? (
            <LoadFailureLine
              sentence={t("Oh no, can't reach the server")}
              busy={loading}
              onRetry={() => setAttempt((count) => count + 1)}
            />
          ) : (
            <Text style={styles.empty}>
              {query.trim()
                ? loading
                  ? t("Searching…")
                  : t("No results")
                : t("Search conversations, files, and routines")}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <SearchRow
            hit={item}
            onPress={() =>
              router.push(
                mobileSearchDestination(
                  item,
                  sharedWithMe(bots.find((bot) => bot.id === item.botId)),
                ),
              )
            }
          />
        )}
      />
    </View>
  );
}
