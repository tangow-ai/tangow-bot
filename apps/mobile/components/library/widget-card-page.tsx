import { buildWidgetDocument, WIDGET_LAYOUT_WIDTH } from "@tangow/core/widget";
import { homeWidgetSize, sizes } from "@tangow/ui-tokens";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import WebView from "react-native-webview";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native";
import { useWidgetPage } from "../../lib/use-widget-page";
import { useWebViewSlot } from "../../lib/webview-slots";

const SCALE = sizes.libraryCard / WIDGET_LAYOUT_WIDTH;

/** File previews keep their icon tile until they have a slot and their page has painted. */
export function WidgetCardPage({ html }: { html: string }) {
  const held = useWebViewSlot();
  return held ? <WidgetPicture html={html} /> : null;
}

/** A scaled, non-interactive picture. Only a home drawing runs its text-fitting script. */
export function WidgetPicture({ html, homeWidth }: { html: string; homeWidth?: number }) {
  const theme = useResolvedAppearance();
  const home = homeWidth !== undefined;
  const document = useMemo(
    () => buildWidgetDocument({ html, theme, bare: home, preview: !home }),
    [html, theme, home],
  );
  return <Picture key={document} document={document} homeWidth={homeWidth} />;
}

function Picture({ document, homeWidth }: { document: string; homeWidth?: number }) {
  const tokens = useMobileTokens();
  const [source] = useState(() => ({ html: document }));
  const page = useWidgetPage();
  // The document is the only page it may show: iOS can ask for it again, anything else is refused.
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: tokens.card, opacity: page.painted ? 1 : 0 },
      ]}
    >
      <WebView
        key={page.instance}
        source={source}
        // Open on purpose: a URL outside this list would be handed to Safari; the line below refuses it.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
        onLoad={page.markPainted}
        onContentProcessDidTerminate={page.terminate}
        javaScriptEnabled={homeWidth !== undefined}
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
        style={
          homeWidth
            ? [
                styles.page,
                homeWidgetSize,
                { transform: [{ scale: homeWidth / homeWidgetSize.width }] },
              ]
            : styles.page
        }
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
