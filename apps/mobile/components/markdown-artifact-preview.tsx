import { ChatMarkdown } from "@tangow/chat-ui/native";
import { csvToMarkdownTable, isPreviewablePdf, libraryPreviewText } from "@tangow/core";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Platform,
  PlatformColor,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { mobileTokens } from "../lib/appearance";
import type { MobileArtifactTarget } from "../lib/artifact-open";
import {
  mobileArtifactImageUri,
  openMobileArtifact,
  readMobileArtifactText,
} from "../lib/artifact-open";
import { useI18n } from "../lib/i18n";
import { useResolvedAppearance } from "../lib/native";
import { pdfNavigation } from "../lib/pdf-preview";
import { nativeTextStyle } from "../lib/typography";
import { Surface } from "./surface";
import { ViewerHeader } from "./viewer-header";

export type MarkdownArtifactPreviewTarget = {
  artifactId: string;
  name: string;
  mimeType: string;
};

export function MarkdownArtifactPreview({
  threadTarget,
  target,
  onClose,
  onShowInConversation,
  headerAccessory,
}: {
  threadTarget: MobileArtifactTarget;
  target: MarkdownArtifactPreviewTarget;
  onClose: () => void;
  /** Offered in the header when the viewer is opened outside its conversation. */
  onShowInConversation?: () => void;
  /** Leads the header's actions: the Library puts its version picker here. */
  headerAccessory?: ReactNode;
}) {
  const { t } = useI18n();
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; markdown: string }
    | { status: "pdf"; uri: string }
    | { status: "error"; message: string }
  >({ status: "loading" });
  const targetBotId = "botId" in threadTarget ? threadTarget.botId : undefined;
  const targetGroupId = "groupId" in threadTarget ? threadTarget.groupId : undefined;
  const targetSpaceId = threadTarget.spaceId;
  const isPdf = isPreviewablePdf(target);
  const isCsv = libraryPreviewText(target) === "csv";

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const requestTarget: MobileArtifactTarget =
      targetBotId !== undefined
        ? { botId: targetBotId, spaceId: targetSpaceId }
        : { groupId: targetGroupId!, spaceId: targetSpaceId };
    const load: Promise<typeof state> = isPdf
      ? // The cached file is named by type, so a PDF sent as plain bytes still gets its .pdf extension.
        mobileArtifactImageUri(requestTarget, target.artifactId, "application/pdf").then((uri) => ({
          status: "pdf",
          uri,
        }))
      : readMobileArtifactText(requestTarget, target.artifactId, target.mimeType).then((text) => ({
          status: "ready",
          markdown: isCsv
            ? csvToMarkdownTable(text, (shown, total) =>
                t("First {shown} of {total} rows", { shown, total }),
              )
            : text,
        }));
    void load
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch((error) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : t("Could not load this file."),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [targetBotId, targetGroupId, targetSpaceId, target.artifactId, target.mimeType, isPdf, isCsv]);

  // WebKit draws a PDF on the system background (pure black or white), not the page tone: the
  // viewer takes it too, so no line shows where the header meets the pages.
  const background =
    isPdf && Platform.OS === "ios" ? PlatformColor("systemBackground") : tokens.background;

  return (
    <Modal animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose}>
      {/* No bottom padding: a PDF runs under the home indicator. */}
      <View
        style={{
          flex: 1,
          backgroundColor: background,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <ViewerHeader
          title={target.name}
          onClose={onClose}
          versions={headerAccessory}
          onShowInConversation={onShowInConversation}
          shareLabel={t("Share {name}", { name: target.name })}
          onShare={() =>
            void openMobileArtifact(
              threadTarget,
              target.artifactId,
              target.name,
              target.mimeType,
            ).catch((error) =>
              Alert.alert(
                t("Could not share file"),
                error instanceof Error ? error.message : t("Try again."),
              ),
            )
          }
        />
        {state.status === "pdf" ? (
          <WebView
            source={{ uri: state.uri }}
            allowingReadAccessToURL={state.uri}
            // Every request reaches pdfNavigation: the library would hand a non-whitelisted
            // scheme (tel:, mailto:) to the system without asking it.
            originWhitelist={["*"]}
            onShouldStartLoadWithRequest={(request) => {
              const navigation = pdfNavigation(request.url, state.uri);
              if (navigation === "external")
                void Linking.openURL(request.url).catch(() => undefined);
              return navigation === "allow";
            }}
            javaScriptEnabled={false}
            // Keeps the last page scrollable above the home indicator.
            contentInsetAdjustmentBehavior="automatic"
            style={{ flex: 1, backgroundColor: background }}
          />
        ) : (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: 24,
              paddingTop: 28,
              paddingBottom: 28 + insets.bottom,
            }}
          >
            {state.status === "loading" ? (
              <Text style={{ color: tokens.mutedForeground, ...nativeTextStyle("body") }}>
                {t("Loading preview…")}
              </Text>
            ) : state.status === "error" ? (
              <Surface style={{ borderColor: tokens.destructive, padding: 14 }}>
                <Text style={{ color: tokens.destructive, ...nativeTextStyle("body") }}>
                  {state.message}
                </Text>
              </Surface>
            ) : (
              <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
                {state.markdown}
              </ChatMarkdown>
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}
