import { ChatMarkdown } from "@tangow/chat-ui/native";
import { isPreviewablePdf } from "@tangow/core";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  View,
} from "react-native";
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
import { NativeSymbol } from "./native-symbol";
import { Surface } from "./surface";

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
  /** Sits before the header's actions: the Library puts its version picker here. */
  headerAccessory?: ReactNode;
}) {
  const { t } = useI18n();
  const colorScheme = useResolvedAppearance();
  const tokens = mobileTokens();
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
      : readMobileArtifactText(requestTarget, target.artifactId, target.mimeType).then(
          (markdown) => ({ status: "ready", markdown }),
        );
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
  }, [targetBotId, targetGroupId, targetSpaceId, target.artifactId, target.mimeType, isPdf]);

  return (
    <Modal animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
        <View
          style={{
            height: 54,
            flexDirection: "row",
            alignItems: "center",
            borderBottomWidth: 1,
            borderBottomColor: tokens.border,
            paddingHorizontal: 12,
          }}
        >
          <Text
            numberOfLines={1}
            style={{ flex: 1, color: tokens.foreground, fontSize: 15, fontWeight: "500" }}
          >
            {target.name}
          </Text>
          {headerAccessory}
          {onShowInConversation ? (
            <Pressable
              accessibilityLabel={t("Show in conversation")}
              hitSlop={8}
              onPress={() => {
                onClose();
                onShowInConversation();
              }}
              style={{ padding: 10 }}
            >
              <NativeSymbol
                ios="text.bubble"
                android="chatbubble-outline"
                size={19}
                color={tokens.mutedForeground}
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel={t("Share {name}", { name: target.name })}
            hitSlop={8}
            onPress={() =>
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
            style={{ padding: 10 }}
          >
            <NativeSymbol
              ios="square.and.arrow.up"
              android="share-social-outline"
              size={19}
              color={tokens.mutedForeground}
            />
          </Pressable>
          <Pressable
            accessibilityLabel={t("Close preview")}
            hitSlop={8}
            onPress={onClose}
            style={{ padding: 10 }}
          >
            <NativeSymbol ios="xmark" android="close" size={19} color={tokens.mutedForeground} />
          </Pressable>
        </View>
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
            style={{ flex: 1, backgroundColor: tokens.background }}
          />
        ) : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 28 }}>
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
      </SafeAreaView>
    </Modal>
  );
}
