import type { SearchHit } from "@tangow/contracts";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Keyboard, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AmbientBackground } from "../../../components/ambient-background";
import { useInbox } from "../../../components/home/inbox-provider";
import { SearchRow } from "../../../components/home/rows";
import { createHomeStyles, TITLE_MAX_SCALE } from "../../../components/home/styles";
import { useTabBarClearance } from "../../../components/home/tab-bar";
import { LoadFailureLine } from "../../../components/load-failure";
import { NativeSymbol } from "../../../components/native-symbol";
import { VoiceRoom } from "../../../components/voice-layer";
import { mobileTokens, resolveMobileAppearance } from "../../../lib/appearance";
import { failureText } from "../../../lib/failure-text";
import { useI18n } from "../../../lib/i18n";
import { useThemedStyles } from "../../../lib/native";
import { querySpaceSearch } from "../../../lib/search";
import { mobileSearchDestination } from "../../../lib/search-destination";
import { sharedWithMe } from "../../../lib/shared-bot";
import { openChat } from "../../../lib/tab-navigation";

export default function SearchTab() {
  const tokens = mobileTokens();
  const appearance = resolveMobileAppearance();
  const styles = useThemedStyles(createHomeStyles);
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearance = useTabBarClearance();
  const { bots, spaces } = useInbox();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  /** Why the last search found nothing out, until one gets an answer. */
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);

  useFocusEffect(useCallback(() => () => Keyboard.dismiss(), []));

  // The inbox just loaded, so the server answers: a search it missed runs by itself.
  useEffect(() => {
    if (!loading && failure === t("Oh no, can't reach the server")) {
      setAttempt((count) => count + 1);
    }
  }, [spaces]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setFailure(null);
      setLoading(false);
      setRetrying(false);
      return;
    }
    const abort = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      void querySpaceSearch(trimmed)
        .then((found) => {
          if (abort.signal.aborted) return;
          setHits(found);
          setFailure(null);
        })
        .catch((err) => {
          if (abort.signal.aborted) return;
          setHits([]);
          setFailure(failureText(err, t("Oh no, can't reach the server")));
        })
        .finally(() => {
          if (abort.signal.aborted) return;
          setLoading(false);
          setRetrying(false);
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
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          style={styles.largeTitle}
        >
          {t("Search")}
        </Text>
        {/* The field sits closer to the title than a list does. */}
        <VoiceRoom height={70} />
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
            maxLength={200}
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
          failure ? (
            <LoadFailureLine
              sentence={failure}
              busy={retrying}
              onRetry={() => {
                setRetrying(true);
                setAttempt((count) => count + 1);
              }}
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
            onPress={() => {
              const to = mobileSearchDestination(
                item,
                sharedWithMe(bots.find((bot) => bot.id === item.botId)),
              );
              if (to.pathname === "/bot-routine") router.push(to);
              else openChat(to);
            }}
          />
        )}
      />
    </View>
  );
}
