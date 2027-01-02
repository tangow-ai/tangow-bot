import type { LiveVoiceService } from "@tangow/core";
import { liveVoiceChoice, liveVoiceServices } from "@tangow/core";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { Group, LoadFailed, LoadingRows, QuietLine, Row } from "../components/bot-page/kit";
import { NativeSymbol } from "../components/native-symbol";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { useLiveVoiceSetup } from "../lib/use-live-voice-setup";
import { voiceServiceHref } from "../lib/voice-line";
import { returnToVoice } from "../lib/voice-request";

/** The service that runs voice mode, in every space; a tap on a connected one chooses it. */
export default function VoiceModeScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const tokens = useMobileTokens();
  /** The bot to talk to, when its conversation led here. */
  const { name: botName } = useLocalSearchParams<{ name?: string }>();
  const { setup, error, saving, choose, retry } = useLiveVoiceSetup();

  async function pick(provider: string) {
    if (await choose(provider)) await returnToVoice();
  }

  function row(service: LiveVoiceService) {
    const connected = service.connection === "connected";
    const reconnect = service.connection === "reconnect";
    const connect = () => router.push(voiceServiceHref(service));
    return (
      <Row
        key={service.id}
        label={service.name}
        subline={
          reconnect
            ? t("Reconnect")
            : connected
              ? null
              : service.subscription
                ? t("Subscription")
                : t("API key")
        }
        sublineTone={reconnect ? "destructive" : "muted"}
        value={service.recommended && !reconnect ? t("Recommended") : null}
        checked={connected ? service.chosen : undefined}
        chevron={!connected}
        disabled={saving}
        onPress={connected ? () => void pick(service.id) : connect}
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

  const voice = setup ? liveVoiceChoice(setup.catalog, setup.status) : null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: tokens.background }}
      contentContainerStyle={styles.content}
    >
      {setup && error ? <QuietLine>{error}</QuietLine> : null}
      {setup ? (
        <Group
          label={botName ? t("Choose a service to talk to {botName}", { botName }) : undefined}
        >
          {liveVoiceServices(setup.catalog, setup.status).map(row)}
        </Group>
      ) : error ? (
        <LoadFailed onRetry={() => void retry()} />
      ) : (
        <LoadingRows />
      )}
      {voice ? (
        <Group>
          <Row
            label={t("Voice")}
            value={voice.selected.label}
            chevron
            disabled={saving}
            onPress={() => router.push("/voice-live-voice")}
          />
        </Group>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingTop: 24, gap: 16 },
  manage: { alignSelf: "center" },
});
