import type { MessageBlock } from "@tangow/contracts";
import { buildWidgetDocument, parseWidgetHeightMessage } from "@tangow/core/widget";
import { homeWidgetSize, radii, sizes } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import type { WebViewMessageEvent } from "react-native-webview";
import WebView from "react-native-webview";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance";
import type { MobileArtifactTarget } from "../lib/artifact-open";
import { useI18n } from "../lib/i18n";
import { useResolvedAppearance } from "../lib/native";
import { HAS_HOME_WIDGET } from "../lib/session-store";
import { shadowsForAppearance } from "../lib/theme";
import { nativeTextStyle } from "../lib/typography";
import { HomeWidgetLine } from "./home-widget-line";
import { HomeWidgetViewer } from "./home-widget-viewer";
import { NativeSymbol } from "./native-symbol";
import { useWidgetHtml, WidgetViewer } from "./widget-viewer";

function openWidgetLink(url: string) {
  if (url.startsWith("https:")) void Linking.openURL(url).catch(() => undefined);
}

/** Stands in for a widget until its content has painted; pulses like the app's other loaders. */
function WidgetSkeleton({ overlay = false }: { overlay?: boolean }) {
  const tokens = mobileTokens();
  const progress = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    cancelAnimation(progress);
    if (reducedMotion) return;
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => cancelAnimation(progress);
  }, [progress, reducedMotion]);
  const pulse = useAnimatedStyle(() => ({ opacity: 0.45 + progress.value * 0.55 }));
  const block = {
    backgroundColor: tokens.foreground,
    opacity: 0.1,
    borderRadius: radii.card,
    flexShrink: 1,
  };
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.skeleton, overlay ? styles.overlay : null, pulse]}
    >
      <View style={[block, { height: 20, width: "40%", borderRadius: radii.chip }]} />
      <View style={[block, { height: 56 }]} />
      <View style={[block, { height: 56 }]} />
    </Animated.View>
  );
}

function WidgetWebView({
  html,
  fullscreen = false,
  bare = false,
  onReady,
}: {
  html: string;
  fullscreen?: boolean;
  bare?: boolean;
  /** First height report: the widget's content has painted. */
  onReady?: () => void;
}) {
  const theme = useResolvedAppearance();
  const [height, setHeight] = useState(192);
  const frame = useRef<WebView>(null);
  const [source] = useState(() => ({ html: buildWidgetDocument({ html, theme, bare }) }));
  const themeScript = `window.postMessage(${JSON.stringify({ tangowWidgetTheme: theme })}, "*"); true;`;
  useEffect(() => {
    frame.current?.injectJavaScript(themeScript);
  }, [themeScript]);
  return (
    <WebView
      ref={frame}
      onLoadEnd={() => frame.current?.injectJavaScript(themeScript)}
      source={source}
      originWhitelist={["*"]}
      onShouldStartLoadWithRequest={(request) => {
        if (request.url.startsWith("about:")) return true;
        if (!bare && request.navigationType === "click") openWidgetLink(request.url);
        return false;
      }}
      onOpenWindow={bare ? undefined : ({ nativeEvent }) => openWidgetLink(nativeEvent.targetUrl)}
      scrollEnabled={fullscreen}
      bounces={false}
      overScrollMode="never"
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      onMessage={(event: WebViewMessageEvent) => {
        if (fullscreen) return;
        const measured = parseWidgetHeightMessage(event.nativeEvent.data);
        if (measured === null) return;
        if (!bare) setHeight(Math.min(measured, 20_000));
        onReady?.();
      }}
      style={[styles.webview, fullscreen || bare ? styles.fullscreen : { height, flex: 0 }]}
    />
  );
}

/** The widget full screen, the page that scrolls on its own. */
function WidgetFullscreen({
  visible,
  title,
  artifactId,
  html,
  failed = false,
  onClose,
  onShowInConversation,
  headerAccessory,
}: {
  visible: boolean;
  title: string;
  artifactId: string;
  /** Absent while the document loads, or when it could not. */
  html?: string;
  /** The document could not be read: say so instead of loading for ever. */
  failed?: boolean;
  onClose: () => void;
  onShowInConversation?: () => void;
  headerAccessory?: ReactNode;
}) {
  const { t } = useI18n();
  const tokens = mobileTokens();
  if (!visible) return null;
  return (
    <WidgetViewer
      title={title}
      onClose={onClose}
      versions={headerAccessory}
      onShowInConversation={onShowInConversation}
    >
      {html !== undefined ? <WidgetWebView key={artifactId} html={html} fullscreen /> : null}
      {html === undefined ? (
        <Text style={{ color: tokens.mutedForeground, padding: 16, ...nativeTextStyle("meta") }}>
          {failed ? t("Could not load this file.") : t("Loading preview…")}
        </Text>
      ) : null}
    </WidgetViewer>
  );
}

/**
 * A widget opened on its own, outside a thread: the Library's. Nothing runs until it is on screen,
 * so a card for it never loads the widget's script.
 */
export function WidgetArtifactViewer({
  target,
  artifactId,
  title,
  onClose,
  onShowInConversation,
  headerAccessory,
}: {
  target: MobileArtifactTarget;
  artifactId: string;
  title: string;
  onClose: () => void;
  onShowInConversation?: () => void;
  /** Leads the header's actions: the Library puts its version picker here. */
  headerAccessory?: ReactNode;
}) {
  const state = useWidgetHtml(target, artifactId);
  return (
    <WidgetFullscreen
      visible
      title={title}
      artifactId={artifactId}
      html={state.status === "ready" ? state.html : undefined}
      failed={state.status === "error"}
      onClose={onClose}
      onShowInConversation={onShowInConversation}
      headerAccessory={headerAccessory}
    />
  );
}

export function WidgetCard({
  block,
  artifactTarget,
}: {
  block: Extract<MessageBlock, { kind: "widget" }>;
  artifactTarget: MobileArtifactTarget;
}) {
  const { t } = useI18n();
  const tokens = mobileTokens();
  const [expanded, setExpanded] = useState(false);
  const [painted, setPainted] = useState(false);
  const markPainted = useCallback(() => setPainted(true), []);
  const state = useWidgetHtml(artifactTarget, block.artifactId);
  // The bot's paper, exactly as its bubble draws it.
  const paper = {
    borderRadius: radii.bubble,
    backgroundColor: tokens.chatBot,
    boxShadow: shadowsForAppearance(resolveMobileAppearance()).bubble,
  };
  const failure = state.status === "error" ? t("Could not load this file.") : null;
  const error = failure ? (
    <Text style={{ color: tokens.destructive, ...nativeTextStyle("meta") }}>{failure}</Text>
  ) : null;
  if (block.homeWidgetId) {
    return (
      <View style={styles.homeWidget}>
        <Pressable
          onPress={() => setExpanded(true)}
          accessibilityRole="button"
          accessibilityLabel={failure ?? block.title}
          style={[styles.picture, { boxShadow: paper.boxShadow }]}
        >
          {state.status === "ready" ? (
            <View
              accessibilityElementsHidden
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, !painted && styles.hidden]}
            >
              <WidgetWebView key={block.artifactId} html={state.html} bare onReady={markPainted} />
            </View>
          ) : null}
          {error ? (
            <View style={styles.error}>{error}</View>
          ) : state.status === "loading" || !painted ? (
            <WidgetSkeleton overlay />
          ) : null}
        </Pressable>
        {HAS_HOME_WIDGET ? <HomeWidgetLine id={block.homeWidgetId} /> : null}
        {expanded ? (
          <HomeWidgetViewer
            id={block.homeWidgetId}
            source={{ block, target: artifactTarget }}
            onClose={() => setExpanded(false)}
          />
        ) : null}
      </View>
    );
  }
  if (state.status === "error") return <View style={[styles.error, paper]}>{error}</View>;
  // The title row the widget's page starts under, on the bot's paper like a bubble.
  const header = (
    <View style={styles.header}>
      <Text
        numberOfLines={1}
        style={[styles.title, { color: tokens.mutedForeground }, nativeTextStyle("blockHeader")]}
      >
        {block.title}
      </Text>
      {state.status === "ready" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Open in full screen")}
          onPress={() => setExpanded(true)}
          style={styles.expand}
        >
          <NativeSymbol
            ios="arrow.up.left.and.arrow.down.right"
            android="expand-outline"
            size={18}
            color={tokens.mutedForeground}
          />
        </Pressable>
      ) : null}
    </View>
  );
  if (state.status === "loading") {
    return (
      <View style={[styles.card, paper]}>
        {header}
        <WidgetSkeleton />
      </View>
    );
  }
  return (
    <>
      <View style={[styles.card, paper]}>
        {header}
        <View>
          <View style={painted ? null : styles.hidden}>
            <WidgetWebView key={block.artifactId} html={state.html} onReady={markPainted} />
          </View>
          {painted ? null : <WidgetSkeleton overlay />}
        </View>
      </View>
      <WidgetFullscreen
        visible={expanded}
        title={block.title}
        artifactId={block.artifactId}
        html={state.html}
        onClose={() => setExpanded(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  homeWidget: { alignSelf: "flex-start", width: "100%", maxWidth: homeWidgetSize.width },
  picture: {
    aspectRatio: homeWidgetSize.width / homeWidgetSize.height,
    borderRadius: radii.block,
    overflow: "hidden",
  },
  webview: { backgroundColor: "transparent" },
  fullscreen: { flex: 1 },
  skeleton: { height: 192, gap: 12, padding: 16 },
  overlay: { position: "absolute", top: 0, left: 0, right: 0, maxHeight: "100%" },
  hidden: { opacity: 0 },
  error: { padding: 16 },
  card: { width: "100%", overflow: "hidden" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: sizes.mobileStack,
    paddingStart: 16,
    paddingEnd: 4,
  },
  title: { flex: 1, minWidth: 0 },
  expand: {
    borderRadius: radii.pill,
    width: sizes.mobileStack,
    height: sizes.mobileStack,
    alignItems: "center",
    justifyContent: "center",
  },
});
