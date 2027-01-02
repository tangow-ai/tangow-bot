import { useRouter } from "expo-router";
import { useEffect } from "react";
import { AccessibilityInfo, Linking, StyleSheet, Text } from "react-native";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import type { VoiceLineCopy } from "../lib/voice-line";
import { dropVoiceLine } from "../lib/voice-live";
import { FailureButton, FailureRow } from "./run-failure-line";

/** Why the voice ended. The voice's layer announces it, so the line itself stays silent. */
export function VoiceLine({ line: { sentence, failed, fix } }: { line: VoiceLineCopy }) {
  const router = useRouter();
  if (!failed) return <SystemLine>{sentence}</SystemLine>;
  return (
    <FailureRow sentence={sentence}>
      {fix ? (
        <FailureButton
          label={fix.label}
          onPress={() => {
            dropVoiceLine();
            if (fix.opens === "phoneSettings") void Linking.openSettings();
            else router.push(fix.opens);
          }}
        />
      ) : null}
    </FailureRow>
  );
}

/** The company the voice goes through, until the bot has answered aloud. */
export function VoiceNotice({ name, company }: { name: string; company: string }) {
  const { t } = useI18n();
  const sentence = t("Your voice and {name}’s replies go through {company}.", { name, company });
  useEffect(() => {
    AccessibilityInfo.announceForAccessibilityWithOptions(sentence, { queue: true });
  }, [sentence]);
  return <SystemLine>{sentence}</SystemLine>;
}

function SystemLine({ children }: { children: string }) {
  const tokens = useMobileTokens();
  return <Text style={[styles.system, { color: tokens.mutedForeground }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  system: { paddingVertical: 4, textAlign: "center", ...nativeTextStyle("meta") },
});
