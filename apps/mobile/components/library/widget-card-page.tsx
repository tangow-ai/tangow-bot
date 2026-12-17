import { buildWidgetDocument } from "@tangow/core/widget";
import { sizes } from "@tangow/ui-tokens";
import { useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import WebView from "react-native-webview";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native";
import { useWebViewSlot } from "../../lib/webview-slots";

/** The width a widget lays out at before it is scaled down to the card, as on web. */
const LAYOUT_WIDTH = 240;
const SCALE = sizes.libraryCard / LAYOUT_WIDTH;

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
  // The document itself is the only load: anything else, or anything after it, is refused.
  const settled = useRef(false);
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, { backgroundColor: tokens.card, opacity: loaded ? 1 : 0 }]}
    >
      <WebView
        source={source}
        originWhitelist={["about:*"]}
        onShouldStartLoadWithRequest={(request) =>
          !settled.current && request.url === "about:blank"
        }
        onLoad={() => setLoaded(true)}
        onLoadEnd={() => {
          settled.current = true;
        }}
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
    width: LAYOUT_WIDTH,
    height: (LAYOUT_WIDTH * sizes.libraryPreview) / sizes.libraryCard,
    backgroundColor: "transparent",
    transform: [{ scale: SCALE }],
    transformOrigin: "top left",
  },
});
