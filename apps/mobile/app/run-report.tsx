import { ChatMarkdown, truncateMarkdownForRender } from "@tangow/chat-ui/native";
import type { RunStatus } from "@tangow/contracts";
import { recapView } from "@tangow/core";
import { radii, sizes } from "@tangow/ui-tokens";
import type { Href } from "expo-router";
import { Stack, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { CapsuleButton } from "../components/AskActions";
import { LoadFailed, LoadingRows, QuietLine } from "../components/bot-page/kit";
import { NativeSymbol } from "../components/native-symbol";
import { RunFacts } from "../components/run-facts";
import { mobileTokens } from "../lib/appearance";
import { runOpening } from "../lib/bot-activity";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useResolvedAppearance, useThemedStyles } from "../lib/native";
import { inSelectedTab, openChat as openChatInTab, selectedTabRoutes } from "../lib/tab-navigation";
import { nativeTextStyle } from "../lib/typography";
import { useRunDetails, useRunRecap } from "../lib/use-run-read";

/**
 * A run's whole result in a native sheet: a way into its chat, what it recorded about itself, folded,
 * then its words in the chat's markdown.
 */
export default function RunReport() {
  const {
    runId = "",
    title = "",
    meta = "",
    status = "completed",
    botId = "",
    botName = "",
    groupId = "",
    groupName = "",
    sourceMessageId = "",
    chat = "",
  } = useLocalSearchParams<{
    runId: string;
    title: string;
    meta: string;
    status: RunStatus;
    botId: string;
    botName: string;
    groupId: string;
    groupName: string;
    sourceMessageId: string;
    chat: string;
  }>();
  const navigation = useNavigation();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const { t } = useI18n();
  const recap = useRunRecap(runId);
  const details = useRunDetails(runId);
  const view = recapView(recap.read, {
    status,
    sourceMessageId: sourceMessageId || null,
  });
  const { body } = view;
  const openChat = () => {
    const root = navigation.getState();
    const { via, to } = runOpening(selectedTabRoutes(root), {
      botId,
      botName,
      groupId: groupId || null,
      groupName: groupName || null,
      sourceMessageId: view.jumpTo,
    });
    if (via === "push") openChatInTab(router, root, to);
    else {
      // Back down to the chat already open in this tab: close the screens over the tabs first.
      router.dismissAll();
      router.dismissTo(inSelectedTab(root, to) as Href);
    }
  };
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
      {chat === "1" && view.opensChat ? (
        <View style={styles.action}>
          <CapsuleButton
            kind="secondary"
            height={sizes.capsule}
            label={t("Open in chat")}
            icon={
              <NativeSymbol
                ios="arrow.up.forward"
                android="open-outline"
                size={13}
                weight="semibold"
                color={tokens.foreground}
              />
            }
            onPress={openChat}
          />
        </View>
      ) : null}
      {details.read === "loading" ? (
        <View style={[styles.details, styles.skeleton]} />
      ) : details.read === "failed" ? (
        // One retry is enough when neither could be read.
        body.kind === "failed" ? null : (
          <LoadFailed onRetry={details.retry} />
        )
      ) : details.read ? (
        <View style={styles.details}>
          <RunFacts details={details.read} />
        </View>
      ) : null}
      {body.kind === "loading" ? (
        <LoadingRows />
      ) : body.kind === "failed" ? (
        <LoadFailed
          onRetry={() => {
            recap.retry();
            if (details.read === "failed") details.retry();
          }}
        />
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
    screen: { flex: 1, backgroundColor: tokens.popover },
    content: { paddingHorizontal: 20, paddingTop: 28, paddingBottom: 40, gap: 6 },
    title: { color: tokens.foreground, ...nativeTextStyle("composer", { weight: 600, size: 20 }) },
    meta: {
      color: tokens.mutedForeground,
      marginBottom: 14,
      ...nativeTextStyle("meta", { size: 15 }),
    },
    action: { marginBottom: 14 },
    details: { marginBottom: 14 },
    skeleton: { height: 18, width: "55%", borderRadius: radii.chip, backgroundColor: tokens.muted },
  });
}
