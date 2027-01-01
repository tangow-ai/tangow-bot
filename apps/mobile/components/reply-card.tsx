import type { ReplyRequest } from "@tangow/contracts";
import { radii, sizes } from "@tangow/ui-tokens";
import { useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { FadeIn } from "react-native-reanimated";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance";
import { CHAT_MOTION } from "../lib/chat-motion";
import { failureText } from "../lib/failure-text";
import { commitHaptic } from "../lib/haptics";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import { shadowsForAppearance } from "../lib/theme";
import { nativeTextStyle } from "../lib/typography";
import { NativeSymbol } from "./native-symbol";
import { AnswerField } from "./question-card-parts";
import { UserBubble } from "./user-bubble";

type Action = "send" | "remove";

/**
 * A question from a conversation, on the bot's paper: unlike a decision card it holds up no run.
 * A suggestion only fills the field; the arrow sends. Swiping left takes it off the list unanswered.
 */
export function ReplyCard({
  request,
  disabled,
  onSend,
  onRemove,
}: {
  request: ReplyRequest["request"];
  disabled: boolean;
  onSend: (text: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const [text, setText] = useState("");
  const [running, setRunning] = useState<Action | null>(null);
  const [failure, setFailure] = useState<{ action: Action; message: string } | null>(null);
  const busy = disabled || running !== null;
  const reply = text.trim();

  async function run(action: Action) {
    if (busy || (action === "send" && !reply)) return;
    setRunning(action);
    setFailure(null);
    try {
      await (action === "send" ? onSend(reply) : onRemove());
      if (action === "send") commitHaptic();
    } catch (error) {
      const message = failureText(
        error,
        action === "send" ? t("Argh, your message didn't send") : t("Could not remove"),
      );
      setFailure({ action, message });
      setRunning(null);
      // An inline alert role is not read out on iOS.
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  return (
    <Swipeable
      enabled={!busy}
      overshootRight={false}
      // The card slides to the screen's edge, and its own shadow is never clipped.
      containerStyle={styles.swipe}
      renderRightActions={(_progress, _translation, swipe) => (
        <View style={styles.removeSlot}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              swipe.close();
              void run("remove");
            }}
            style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
          >
            <Text style={styles.action}>{t("Remove")}</Text>
          </Pressable>
        </View>
      )}
    >
      <View style={styles.paper}>
        <View style={styles.words}>
          {request.context ? <Text style={styles.context}>{request.context}</Text> : null}
          <Text
            style={styles.question}
            accessibilityActions={[{ name: "remove", label: t("Remove") }]}
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "remove") void run("remove");
            }}
          >
            {request.question}
          </Text>
        </View>
        {request.options ? (
          <View style={styles.options}>
            {request.options.map((option, index) => (
              <Pressable
                key={`${index}:${option}`}
                accessibilityRole="button"
                disabled={busy}
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => setText(option)}
                style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
              >
                <Text style={styles.optionText}>{option}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <AnswerField
          label={t("Reply")}
          text={text}
          canSend={reply !== ""}
          disabled={busy}
          sending={running === "send"}
          onChange={setText}
          onSend={() => void run("send")}
        />
        {failure ? (
          <View style={styles.failure}>
            <Text accessibilityRole="alert" style={styles.failureText}>
              {failure.message}
            </Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={13}
              onPress={() => void run(failure.action)}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Text style={styles.action}>{t("Retry")}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Swipeable>
  );
}

/** What a question leaves for a moment once answered: its line, then the reply. */
export function ReplyReceipt({ question, reply }: { question: string; reply: string }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  return (
    <Animated.View entering={FadeIn.duration(CHAT_MOTION.reducedFadeMs)} style={styles.receipt}>
      <View style={styles.receiptLine}>
        <NativeSymbol
          ios="checkmark"
          android="checkmark"
          size={13}
          color={tokens.mutedForeground}
        />
        <Text numberOfLines={1} style={styles.receiptText}>
          {question}
        </Text>
      </View>
      <UserBubble accessibilityLabel={t("Your answer: {answer}", { answer: reply })}>
        {reply}
      </UserBubble>
    </Animated.View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    swipe: { overflow: "visible" },
    removeSlot: { paddingStart: 12 },
    remove: {
      flex: 1,
      minWidth: 96,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 16,
      borderRadius: radii.bubble,
      backgroundColor: tokens.secondary,
    },
    pressed: { opacity: 0.55 },
    action: { color: tokens.foreground, ...nativeTextStyle("meta", { weight: 500 }) },
    paper: {
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: radii.bubble,
      backgroundColor: tokens.chatBot,
      boxShadow: shadowsForAppearance(resolveMobileAppearance()).bubble,
    },
    words: { gap: 4 },
    context: { color: tokens.mutedForeground, ...nativeTextStyle("meta") },
    question: {
      color: tokens.foreground,
      ...nativeTextStyle("body", { size: 17, leading: 22 / 17 }),
    },
    options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    option: {
      maxWidth: "100%",
      minHeight: sizes.quickReply,
      justifyContent: "center",
      paddingHorizontal: 16,
      paddingVertical: 5,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: tokens.optionRing,
    },
    optionPressed: { backgroundColor: tokens.pressed },
    optionText: {
      color: tokens.foreground,
      ...nativeTextStyle("capsule", { weight: 500, leading: 1.4 }),
    },
    failure: { flexDirection: "row", alignItems: "center", gap: 12 },
    failureText: { flex: 1, color: tokens.destructive, ...nativeTextStyle("meta") },
    receipt: { gap: 14 },
    receiptLine: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 },
    receiptText: {
      flexShrink: 1,
      color: tokens.mutedForeground,
      ...nativeTextStyle("meta", { size: 14 }),
    },
  });
}
