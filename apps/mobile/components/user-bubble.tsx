import { AGENT_FOLD_LINES } from "@tangow/chat-ui/chat-view";
import { radii } from "@tangow/ui-tokens";
import type { Ref } from "react";
import { useState } from "react";
import type { TextProps } from "react-native";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { mobileTokens } from "../lib/appearance";
import { t } from "../lib/i18n";
import { useThemedStyles } from "../lib/native";
import { hexWithAlpha } from "../lib/stop-contour-math";
import { nativeTextStyle } from "../lib/typography";
import { THREAD_GUTTER } from "./bot-bubble";

export type UserBubbleProps = TextProps & { ref?: Ref<Text>; agent?: boolean };

/**
 * What the person said, one of the thread's two filled bubbles (the other is
 * the bot's `chatBot` bubble — design contract § Grouping). Mirrors
 * `packages/ui-web/src/user-bubble.tsx`; mobile caps the width at 78% and uses
 * 16/1.45 prose, vs the web 16/24.
 */
export function UserBubble({ agent, style, ...props }: UserBubbleProps) {
  const styles = useThemedStyles(createUserBubbleStyles);
  if (agent) return <AgentBubble {...props} />;
  return <Text style={[styles.bubble, styles.text, style]} {...props} />;
}

function AgentBubble(props: TextProps) {
  const styles = useThemedStyles(createUserBubbleStyles);
  const { width } = useWindowDimensions();
  const maxWidth = Math.floor((width - 2 * THREAD_GUTTER) * 0.78);
  const [expanded, setExpanded] = useState(false);
  const [hiddenHeight, setHiddenHeight] = useState(0);
  const folded = hiddenHeight > 0 && !expanded;
  return (
    <View style={[styles.bubble, { maxWidth }]}>
      <View style={{ overflow: "hidden" }}>
        <Text
          {...props}
          style={[styles.text, folded && { marginBottom: -hiddenHeight }]}
          onTextLayout={({ nativeEvent: { lines } }) => {
            // Constraining the text's height makes iOS report only the visible lines.
            const firstHidden = lines[AGENT_FOLD_LINES];
            const last = lines.at(-1);
            setHiddenHeight(firstHidden && last ? last.y + last.height - firstHidden.y : 0);
          }}
        />
        {folded ? <View pointerEvents="none" style={styles.fade} /> : null}
      </View>
      {hiddenHeight > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((open) => !open)}
          hitSlop={13}
          style={styles.toggle}
        >
          <Text style={styles.action}>{expanded ? t("Show less") : t("Show more")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function AgentLabel({ name }: { name: string }) {
  const styles = useThemedStyles(createUserBubbleStyles);
  return (
    <Text numberOfLines={1} style={styles.label}>
      {t("via {name}", { name })}
    </Text>
  );
}

function createUserBubbleStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    bubble: {
      alignSelf: "flex-end",
      maxWidth: "78%",
      borderRadius: radii.bubble,
      backgroundColor: tokens.chatUser,
      paddingHorizontal: 16,
      paddingVertical: 11,
    },
    text: {
      color: tokens.chatUserForeground,
      ...nativeTextStyle("body", { size: 16, leading: 1.45 }),
    },
    label: {
      alignSelf: "flex-end",
      maxWidth: "78%",
      marginTop: 4,
      paddingEnd: 12,
      color: tokens.mutedForeground,
      ...nativeTextStyle("meta"),
    },
    fade: {
      position: "absolute",
      bottom: 0,
      start: 0,
      end: 0,
      height: 64,
      experimental_backgroundImage: `linear-gradient(to bottom, ${hexWithAlpha(tokens.chatUser, 0)}, ${tokens.chatUser})`,
    },
    toggle: { alignSelf: "flex-start", marginTop: 6 },
    action: {
      color: hexWithAlpha(tokens.chatUserForeground, 0.7),
      ...nativeTextStyle("meta", { weight: 500 }),
    },
  });
}
