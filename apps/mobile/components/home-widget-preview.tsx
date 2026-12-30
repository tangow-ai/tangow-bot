import { homeWidgetSize, radii, shadowsForAppearance, sizes } from "@tangow/ui-tokens";
import { useState } from "react";
import { Text, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { primaryInboxBot } from "../lib/inbox-spaces";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { BotAvatar } from "./bot-avatar";
import { useInboxNow } from "./home/inbox-provider";
import { WidgetPicture } from "./library/widget-card-page";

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

/** The three bars of the Home Screen widget's loading state, scaled with its canvas. */
function Preparing({ scale }: { scale: number }) {
  const tokens = useMobileTokens();
  const backgroundColor = useResolvedAppearance() === "dark" ? tokens.well : tokens.muted;
  const line = { backgroundColor, height: 14 * scale, borderRadius: radii.chip * scale };
  return (
    <View style={{ flex: 1, padding: 18 * scale, justifyContent: "space-between" }}>
      <View style={{ ...line, width: "40%" }} />
      <View
        style={{
          backgroundColor,
          width: "70%",
          height: 38 * scale,
          borderRadius: radii.row * scale,
        }}
      />
      <View style={{ ...line, width: "55%" }} />
    </View>
  );
}

/** Only nearby drawings mount a page. A file elsewhere on the shelf must never block one. */
export function HomeWidgetPreview({
  html,
  live,
  variant,
}: {
  html: string | null | undefined;
  live?: boolean;
  variant?: "thumbnail" | "chat";
}) {
  const [width, setWidth] = useState(0);
  const tokens = useMobileTokens();
  const thumbnail = variant === "thumbnail";
  const scale = width
    ? width / homeWidgetSize.width
    : thumbnail
      ? sizes.capsule / homeWidgetSize.height
      : 1;
  const shadows = shadowsForAppearance(useResolvedAppearance());
  return (
    <View
      pointerEvents="none"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        aspectRatio: homeWidgetSize.width / homeWidgetSize.height,
        ...(thumbnail ? { height: sizes.capsule } : { width: "100%" }),
        backgroundColor: tokens.card,
        borderRadius: radii.block * scale,
        boxShadow:
          variant === "chat"
            ? shadows.bubble
            : live === undefined && !thumbnail
              ? shadows.card
              : shadows.paperEdge,
        overflow: "hidden",
      }}
    >
      {html === null ? <EmptyDrawing /> : <Preparing scale={scale} />}
      {html && width > 0 && live !== false ? <WidgetPicture html={html} homeWidth={width} /> : null}
    </View>
  );
}
