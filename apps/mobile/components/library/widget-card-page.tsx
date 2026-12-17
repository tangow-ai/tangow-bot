import { buildWidgetDocument, WIDGET_LAYOUT_WIDTH } from "@tangow/core/widget";
import { sizes } from "@tangow/ui-tokens";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import WebView from "react-native-webview";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native";
import { useWebViewSlot } from "../../lib/webview-slots";

const SCALE = sizes.libraryCard / WIDGET_LAYOUT_WIDTH;

/**
 * A widget's page drawn on its card, scaled down: no script, no network, no touch. It covers the
 * icon tile only once it has loaded, and only while it holds one of the Library's web view slots.
 */
export function WidgetCardPage({ html }: { html: string }) {
  const held = useWebViewSlot();
  const theme = useResolvedAppearance();
  const document = useMemo(
    () => buildWidgetDocument({ html, theme, preview: true }),
    [html, theme],
  );
  return held ? <Page key={document} document={document} /> : null;
}

function Page({ document }: { document: string }) {
  const tokens = useMobileTokens();
  const [source] = useState(() => ({ html: document }));
  const [loaded, setLoaded] = useState(false);
  // The document is the only page it may show: iOS can ask for it again, anything else is refused.
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, { backgroundColor: tokens.card, opacity: loaded ? 1 : 0 }]}
    >
      <WebView
        source={source}
        // Open on purpose: a URL outside this list would be handed to Safari; the line below refuses it.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
        onLoad={() => setLoaded(true)}
        onContentProcessDidTerminate={() => setLoaded(false)}
        javaScriptEnabled={false}
        pointerEvents="none"
        scrollEnabled={false}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        textInteractionEnabled={false}
        cacheEnabled={false}
        incognito
        allowsInlineMediaPlayback={false}
        mediaPlaybackRequiresUserAction
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={styles.page}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 0,
    width: WIDGET_LAYOUT_WIDTH,
    height: (WIDGET_LAYOUT_WIDTH * sizes.libraryPreview) / sizes.libraryCard,
    backgroundColor: "transparent",
    transform: [{ scale: SCALE }],
    transformOrigin: "top left",
  },
});
