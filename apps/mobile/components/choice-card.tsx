import type { MessageBlock } from "@tangow/contracts";
import { CHOICE_DISMISSED_ANSWER_ID } from "@tangow/contracts";
import { useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";
import { rpc } from "../lib/api";
import { selectionHaptic } from "../lib/haptics";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { CapsuleButton, TERTIARY_CAPSULE_HEIGHT } from "./AskActions";
import { FramedBlock } from "./framed-block";
import { createStyles, Tile } from "./question-card-parts";

/**
 * The focus question a new bot opens with: one tap picks an option and the server follows up with
 * the matching app cards; Dismiss drops the card. Mirrors the web `ChoiceCard`.
 */
export function ChoiceCard({
  botId,
  block,
}: {
  botId: string;
  block: Extract<MessageBlock, { kind: "choice" }>;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  const [pendingOptionId, setPendingOptionId] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [locallyDismissed, setLocallyDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = pendingOptionId !== null || dismissing;

  function fail(message: string) {
    setError(message);
    AccessibilityInfo.announceForAccessibility(message);
  }

  async function choose(optionId: string) {
    if (busy) return;
    selectionHaptic();
    setPendingOptionId(optionId);
    setError(null);
    try {
      // The answered card and the follow-up messages arrive through the thread's own stream.
      await rpc("onboarding/choose", { botId, optionId });
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : t("Could not save this choice"));
      setPendingOptionId(null);
    }
  }

  async function dismiss() {
    if (busy) return;
    setDismissing(true);
    setError(null);
    try {
      await rpc("onboarding/dismissFocus", { botId });
      setLocallyDismissed(true);
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : t("Could not dismiss"));
      setDismissing(false);
    }
  }

  if (locallyDismissed || block.answerId === CHOICE_DISMISSED_ANSWER_ID) return null;

  if (block.answerId) {
    const answer =
      block.options.find((option) => option.id === block.answerId)?.label ?? block.answerId;
    return <FramedBlock question={block.question} answered={t("Answered: {answer}", { answer })} />;
  }

  return (
    <FramedBlock
      question={block.question}
      consequence={block.subtitle}
      actions={
        <CapsuleButton
          kind="tertiary"
          height={TERTIARY_CAPSULE_HEIGHT}
          label={t("Dismiss")}
          disabled={busy}
          onPress={() => void dismiss()}
        />
      }
    >
      <View style={styles.tiles}>
        {block.options.map((option) => {
          const chosen = pendingOptionId === option.id;
          return (
            <Tile
              key={option.id}
              label={option.label}
              selected={chosen}
              disabled={busy}
              trailing={chosen ? "checkmark" : null}
              onPress={() => void choose(option.id)}
            />
          );
        })}
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: tokens.destructive, marginTop: 8, ...nativeTextStyle("meta") }}
        >
          {error}
        </Text>
      ) : null}
    </FramedBlock>
  );
}
