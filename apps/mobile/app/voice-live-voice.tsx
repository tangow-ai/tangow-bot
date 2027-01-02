import { useNavigation, useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { ChoiceSections, LoadFailed, LoadingRows, QuietLine } from "../components/bot-page/kit";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { useLiveVoiceSetup } from "../lib/use-live-voice-setup";
import { liveVoiceChoice } from "../lib/voice-live";

/** The voice of the chosen service; a tap saves it and goes back, a failure stays here. */
export default function VoiceModeVoiceScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const navigation = useNavigation();
  const tokens = useMobileTokens();
  const { setup, error, saving, choose, retry } = useLiveVoiceSetup();
  const voice = setup ? liveVoiceChoice(setup.catalog, setup.status) : null;

  async function pick(voiceId: string) {
    // A save answering after the person went back must not pop the screen under this one.
    if (voice && (await choose(voice.provider, voiceId)) && navigation.isFocused()) router.back();
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: tokens.background }}
      contentContainerStyle={{ padding: 16, paddingTop: 24, gap: 16 }}
    >
      {error && setup ? <QuietLine>{error}</QuietLine> : null}
      {voice ? (
        <ChoiceSections
          options={voice.voices.map(({ id, label, description }) => ({
            id,
            label: description ? `${label} · ${description}` : label,
          }))}
          selected={voice.selected.id}
          disabled={saving}
          onChoose={(voiceId) => void pick(voiceId)}
        />
      ) : error ? (
        <LoadFailed onRetry={() => void retry()} />
      ) : setup ? null : (
        <LoadingRows />
      )}
    </ScrollView>
  );
}
