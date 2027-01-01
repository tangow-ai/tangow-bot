import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { Group, LoadFailed, LoadingRows, QuietLine, Row } from "../components/bot-page/kit";
import { NativeSymbol } from "../components/native-symbol";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { useLiveVoiceSetup } from "../lib/use-live-voice-setup";
import type { LiveServiceRow } from "../lib/voice-live";
import { liveServiceRows } from "../lib/voice-live";

/** The service that runs voice mode, in every space; a tap on a connected one chooses it. */
export default function VoiceModeScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const tokens = useMobileTokens();
  const { setup, error, saving, choose, retry } = useLiveVoiceSetup();

  function row(service: LiveServiceRow) {
    const connected = service.connection === "connected";
    const reconnect = service.connection === "reconnect";
    const connect = () => router.push({ pathname: "/providers", params: service.connect });
    return (
      <Row
        key={service.id}
        label={service.name}
        subline={
          reconnect
            ? t("Reconnect")
            : connected
              ? null
              : service.opensWith === "subscription"
                ? t("Subscription")
                : t("API key")
        }
        sublineTone={reconnect ? "destructive" : "muted"}
        value={service.recommended && !reconnect ? t("Recommended") : null}
        checked={connected ? service.chosen : undefined}
        chevron={!connected}
        disabled={saving}
        onPress={connected ? () => void choose(service.id) : connect}
        control={
          connected ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Manage {name}", { name: service.name })}
              hitSlop={12}
              onPress={connect}
              style={styles.manage}
            >
              <NativeSymbol
                ios="info.circle"
                android="information-circle-outline"
                size={20}
                color={tokens.mutedForeground}
              />
            </Pressable>
          ) : undefined
        }
      />
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: tokens.background }}
      contentContainerStyle={styles.content}
    >
      {setup && error ? <QuietLine>{error}</QuietLine> : null}
      {setup ? (
        <Group>{liveServiceRows(setup.catalog, setup.status).map(row)}</Group>
      ) : error ? (
        <LoadFailed onRetry={() => void retry()} />
      ) : (
        <LoadingRows />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingTop: 24, gap: 16 },
  manage: { alignSelf: "center", paddingHorizontal: 14 },
});
