import { speakingVoices } from "@tangow/core";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Group, Row } from "../components/bot-page/kit";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { native, useThemedStyles } from "../lib/native";
import { useLiveVoiceSetup } from "../lib/use-live-voice-setup";
import { speakText } from "../lib/voice";
import { liveServiceSummary, VOICE_MODE_ON_PHONE } from "../lib/voice-live";

type VoiceCatalogEntry = {
  id: string;
  name: string;
  description: string;
  transcribe: boolean;
  synthesize?: boolean;
};
type VoiceCredential = {
  id: string;
  provider: string;
  voiceId: string;
};
type VoiceStatus = {
  configured: boolean;
  ready: boolean;
  provider: string | null;
  voiceId: string;
};
type VoiceInfo = { id: string; label: string; description?: string };

/** The space's voice choice; keys are connected once in Connections. */
export default function VoiceSettings() {
  const styles = useThemedStyles(createVoiceStyles);
  const { t } = useI18n();
  const router = useRouter();
  const [catalog, setCatalog] = useState<VoiceCatalogEntry[]>([]);
  const [credentials, setCredentials] = useState<VoiceCredential[]>([]);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [provider, setProvider] = useState("");
  const [voiceId, setVoiceId] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<"voice" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextProvider?: string) => {
    const [allProviders, allCredentials, nextStatus] = await Promise.all([
      rpc<VoiceCatalogEntry[]>("voice/catalog"),
      rpc<VoiceCredential[]>("voice/credentials"),
      rpc<VoiceStatus>("voice/status"),
    ]);
    const { catalog: nextCatalog, credentials: nextCredentials } = speakingVoices(
      allProviders,
      allCredentials,
    );
    const selected = nextProvider || nextStatus.provider || nextCredentials[0]?.provider || "";
    setCatalog(nextCatalog);
    setCredentials(nextCredentials);
    setStatus(nextStatus);
    setProvider(selected);
    const cred = nextCredentials.find((entry) => entry.provider === selected);
    setVoiceId(cred?.voiceId ?? "");
    if (cred) {
      setVoices(await rpc<VoiceInfo[]>("voice/voices", { provider: selected }));
    } else {
      setVoices([]);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load()
        .catch((err: unknown) =>
          setError(err instanceof Error ? err.message : t("Could not load voice settings")),
        )
        .finally(() => setLoading(false));
    }, [load]),
  );

  const connectedCatalog = catalog.filter((entry) =>
    credentials.some((cred) => cred.provider === entry.id),
  );
  const selected = catalog.find((entry) => entry.id === provider);
  const credential = credentials.find((entry) => entry.provider === provider);

  async function chooseVoice(nextVoiceId: string) {
    setVoiceId(nextVoiceId);
    setPending("voice");
    try {
      await rpc("voice/setVoice", { voiceId: nextVoiceId, provider: selected?.id });
      await load(selected?.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save that voice"));
    } finally {
      setPending(null);
    }
  }

  async function testVoice() {
    setPending("test");
    setError(null);
    try {
      const ready = await speakText(t("Hi, this is how I'll sound when I read replies out loud."));
      if (!ready) {
        throw new Error(t("Connect a voice provider first."));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not play a sample"));
    } finally {
      setPending(null);
    }
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        {loading ? <ActivityIndicator color={native.secondaryLabel} /> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {VOICE_MODE_ON_PHONE ? <VoiceModeRow /> : null}
        {!loading && !credentials.length ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/providers")}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <Text style={styles.buttonLabel}>{t("Connect a voice provider")}</Text>
          </Pressable>
        ) : null}
        {connectedCatalog.length > 1
          ? connectedCatalog.map((entry) => (
              <Pressable
                key={entry.id}
                accessibilityRole="button"
                accessibilityState={{ selected: provider === entry.id }}
                disabled={pending !== null}
                onPress={() => {
                  setProvider(entry.id);
                  setPending("voice");
                  void load(entry.id)
                    .catch((err: unknown) =>
                      setError(
                        err instanceof Error ? err.message : t("Could not load voice settings"),
                      ),
                    )
                    .finally(() => setPending(null));
                }}
                style={[
                  styles.card,
                  provider === entry.id && styles.cardActive,
                  pending !== null && styles.disabled,
                ]}
              >
                <Text style={styles.cardTitle}>{entry.name}</Text>
                <Text style={styles.cardMeta}>
                  {entry.transcribe ? t("Speak + transcribe") : t("Speak only")}
                </Text>
              </Pressable>
            ))
          : null}
        {selected && credential ? (
          <>
            {voices.length ? (
              <View style={styles.voices}>
                {voices.map((voice) => (
                  <Pressable
                    key={voice.id}
                    disabled={pending !== null}
                    onPress={() => void chooseVoice(voice.id)}
                    style={[styles.voiceRow, pending !== null && styles.disabled]}
                  >
                    <Text style={styles.voiceLabel}>{voice.label}</Text>
                    {voiceId === voice.id ? <Text style={styles.check}>✓</Text> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
            {status?.ready ? (
              <Pressable
                disabled={pending !== null}
                onPress={() => void testVoice()}
                style={styles.secondary}
              >
                <Text style={styles.secondaryLabel}>{t("Hear a sample")}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function VoiceModeRow() {
  const styles = useThemedStyles(createVoiceStyles);
  const { t } = useI18n();
  const router = useRouter();
  const { setup } = useLiveVoiceSetup();
  if (!setup) return null;
  const { name, reconnect } = liveServiceSummary(setup.catalog, setup.status);
  return (
    <>
      <Group>
        <Row
          label={t("Voice mode")}
          subline={reconnect ? name : null}
          value={reconnect ? t("Reconnect") : (name ?? t("Choose"))}
          valueLines={3}
          chevron
          onPress={() => router.push("/voice-live")}
        />
      </Group>
      <Text style={styles.sectionLabel}>{t("Dictation and read aloud")}</Text>
    </>
  );
}

function createVoiceStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 20, gap: 10 },
    error: { color: tokens.destructive, marginBottom: 8 },
    card: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: tokens.border,
      padding: 14,
      backgroundColor: tokens.card,
    },
    cardActive: { borderColor: tokens.ring, backgroundColor: tokens.muted },
    cardTitle: { color: native.label, fontSize: 16 },
    sectionLabel: { color: native.secondaryLabel, fontSize: 14, marginTop: 12 },
    cardMeta: { color: native.tertiaryLabel, marginTop: 4, fontSize: 12 },
    button: {
      marginTop: 8,
      backgroundColor: tokens.primary,
      borderRadius: 12,
      paddingVertical: 12,
      alignItems: "center",
    },
    disabled: { opacity: 0.4 },
    pressed: { opacity: 0.7 },
    buttonLabel: { color: tokens.primaryForeground, fontWeight: "600" },
    voices: { marginTop: 12, borderRadius: 12, borderWidth: 1, borderColor: tokens.border },
    voiceRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: tokens.border,
    },
    voiceLabel: { color: native.label },
    check: { color: tokens.success },
    secondary: { marginTop: 16, alignItems: "center" },
    secondaryLabel: { color: native.secondaryLabel, fontSize: 15 },
  });
}
