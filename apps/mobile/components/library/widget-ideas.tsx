import type { HomeWidgetLibrary } from "@tangow/contracts";
import { homeWidgetIdeas } from "@tangow/core/home-widget";
import { sizes, suggestionCard } from "@tangow/ui-tokens";
import { useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { useI18n } from "../../lib/i18n";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native";
import { nativeTextStyle } from "../../lib/typography";
import { CapsuleButton } from "../AskActions";
import { HomeWidgetPreview } from "../home-widget-preview";
import { useWidgetConversation } from "../home-widget-viewer";
import { SuggestionCard } from "../suggestion-card";

export function WidgetIdeas({
  primary,
  near,
}: {
  primary: NonNullable<HomeWidgetLibrary["primaryBot"]>;
  near: boolean;
}) {
  const { locale } = useI18n();
  const tokens = useMobileTokens();
  const theme = useResolvedAppearance();
  const open = useWidgetConversation();
  const { intro, action, cards } = useMemo(
    () => homeWidgetIdeas(locale, primary.name),
    [locale, primary.name],
  );
  return (
    <View style={{ gap: suggestionCard.gap, paddingTop: suggestionCard.textInset }}>
      <Text
        style={{
          ...nativeTextStyle("working"),
          paddingHorizontal: sizes.stackXs,
          color: tokens.mutedForeground,
        }}
      >
        {intro}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: suggestionCard.padding, paddingHorizontal: sizes.stackXs }}
        snapToInterval={suggestionCard.width + suggestionCard.padding}
        decelerationRate="fast"
      >
        {cards.map(({ id, html, quote, request }) => (
          <SuggestionCard key={id}>
            <View style={{ opacity: suggestionCard.previewOpacity[theme] }}>
              <HomeWidgetPreview
                html={`<style>#home-widget { filter: grayscale(1); }</style>${html}`}
                live={near}
              />
            </View>
            <Text
              style={{
                ...nativeTextStyle("body", { weight: 500 }),
                flexGrow: 1,
                paddingHorizontal: suggestionCard.textInset,
                color: tokens.foreground,
              }}
            >
              {quote}
            </Text>
            <CapsuleButton
              label={action}
              kind="primary"
              height={sizes.mobileStack}
              onPress={() => open({ target: primary, editWidget: request })}
            />
          </SuggestionCard>
        ))}
      </ScrollView>
    </View>
  );
}
