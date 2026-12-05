import { ChatMarkdown, truncateMarkdownForRender } from "@tangow/chat-ui/native";
import { recapView } from "@tangow/core";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Stack, useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet, Text } from "react-native";
import { LoadFailed, LoadingRows, QuietLine } from "../components/bot-page/kit";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useResolvedAppearance, useThemedStyles } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { useRunRecap } from "../lib/use-run-recap";

/** A finished background task's whole report, in the chat's markdown, in a native sheet. */
export default function TaskReport() {
  const {
    runId = "",
    title = "",
    meta = "",
  } = useLocalSearchParams<{
    runId: string;
    title: string;
    meta: string;
  }>();
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const { t } = useI18n();
  const recap = useRunRecap(runId, "", true);
  const { body } = recapView(recap.read, { failed: false, sourceMessageId: null });
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ contentStyle: styles.screen }} />
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {meta ? <Text style={styles.meta}>{meta}</Text> : null}
      {body.kind === "loading" ? (
        <LoadingRows />
      ) : body.kind === "failed" ? (
        <LoadFailed onRetry={recap.retry} />
      ) : body.kind === "text" ? (
        <ChatMarkdown allowImages={false} palette={tokens} colorScheme={colorScheme}>
          {truncateMarkdownForRender(body.text)}
        </ChatMarkdown>
      ) : body.kind === "no_report" ? (
        <QuietLine>{t("No report")}</QuietLine>
      ) : null}
    </ScrollView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    // On Liquid Glass iOS draws the whole sheet, edge included; a fill of ours inside it shows a seam.
    screen: { flex: 1, backgroundColor: isLiquidGlassAvailable() ? "transparent" : tokens.popover },
    content: { paddingHorizontal: 20, paddingTop: 28, paddingBottom: 40, gap: 6 },
    title: { color: tokens.foreground, ...nativeTextStyle("composer", { weight: 600, size: 20 }) },
    meta: {
      color: tokens.mutedForeground,
      marginBottom: 14,
      ...nativeTextStyle("meta", { size: 15 }),
    },
  });
}
