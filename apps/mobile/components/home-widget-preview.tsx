import { homeWidgetSize, radii, shadowsForAppearance, sizes } from "@tangow/ui-tokens";
import { useState } from "react";
import { Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { primaryInboxBot } from "../lib/inbox-spaces";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { BotAvatar } from "./bot-avatar";
import { useInboxNow } from "./home/inbox-provider";
import { WidgetCardPage, WidgetPicture } from "./library/widget-card-page";

function EmptyDrawing() {
  const { t } = useI18n();
  const inbox = useInboxNow();
  const { spaces, me } = inbox();
  const bot = primaryInboxBot(spaces, me?.primaryBotId);
  const tokens = useMobileTokens();
  return (
    <View
      style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: sizes.linkIconInset }}
    >
      {bot ? (
        <BotAvatar still character={bot.avatarCharacter} size={sizes.tabBarAvatar * 2} />
      ) : null}
      <Text style={{ ...nativeTextStyle("meta"), color: tokens.mutedForeground }}>
        {t("Nothing to report")}
      </Text>
    </View>
  );
}

/** Only shelf pictures compete for the limited preview slots. The viewer and reply stay visible. */
export function HomeWidgetPreview({
  html,
  live,
  thumbnail = false,
}: {
  html: string | null;
  live?: boolean;
  thumbnail?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const tokens = useMobileTokens();
  const shadows = shadowsForAppearance(useResolvedAppearance());
  return (
    <View
      pointerEvents="none"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        aspectRatio: homeWidgetSize.width / homeWidgetSize.height,
        ...(thumbnail ? { height: sizes.capsule } : { width: "100%" }),
        backgroundColor: tokens.card,
        borderRadius: (radii.block * width) / homeWidgetSize.width,
        boxShadow: live === undefined && !thumbnail ? shadows.card : shadows.paperEdge,
        overflow: "hidden",
      }}
    >
      {html === null ? (
        <EmptyDrawing />
      ) : (
        width > 0 &&
        (live === undefined ? (
          <WidgetPicture html={html} homeWidth={width} />
        ) : (
          live && <WidgetCardPage html={html} homeWidth={width} />
        ))
      )}
    </View>
  );
}
