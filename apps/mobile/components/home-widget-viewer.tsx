import type { MessageBlock } from "@tangow/contracts";
import { sizes, space } from "@tangow/ui-tokens";
import { useRouter } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Text, View } from "react-native";
import { refreshHomeWidgetLibrary, refreshHomeWidgets, rpc } from "../lib/api";
import type { MobileArtifactTarget } from "../lib/artifact-open";
import type { HomeCard } from "../lib/home-widgets";
import { homeCardTitle, homeWidgetLibrary, widgetConversation } from "../lib/home-widgets";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { openMobileSpace } from "../lib/open-space";
import { HAS_HOME_WIDGET, reloadHomeWidget } from "../lib/session-store";
import { nextJump, openChat } from "../lib/tab-navigation";
import { CapsuleButton } from "./AskActions";
import { useInboxNow } from "./home/inbox-provider";
import { HomeWidgetLine } from "./home-widget-line";
import { HomeWidgetPreview } from "./home-widget-preview";
import { LibraryVersionMenu } from "./library/version-menu";
import { ViewerHeaderIcon } from "./viewer-header";
import { useWidgetHtml, WidgetViewer } from "./widget-viewer";

type Source = { block: Extract<MessageBlock, { kind: "widget" }>; target: MobileArtifactTarget };

export function DrawingPreview({
  target,
  artifactId,
  thumbnail,
}: {
  target: MobileArtifactTarget;
  artifactId: string;
  thumbnail?: boolean;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const state = useWidgetHtml(target, artifactId);
  if (state.status === "error") {
    return thumbnail ? null : (
      <Text style={{ color: tokens.mutedForeground }}>{t("Could not load this file.")}</Text>
    );
  }
  return (
    <HomeWidgetPreview
      html={state.status === "ready" ? state.html : undefined}
      variant={thumbnail ? "thumbnail" : undefined}
    />
  );
}

/** Navigation carries a reply or an unsent draft. Sending is only a direct action on the shelf. */
export function useWidgetConversation(current?: MobileArtifactTarget) {
  const router = useRouter();
  const inbox = useInboxNow();
  return (destination: {
    target: NonNullable<HomeCard["open"]>;
    messageId?: string;
    editWidget?: string;
  }) => {
    const { target, messageId, editWidget } = destination;
    const { spaces, spaceActionRef } = inbox();
    if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
    if (
      current &&
      ("groupId" in target
        ? "groupId" in current && current.groupId === target.groupId
        : "botId" in current && current.botId === target.botId)
    ) {
      router.setParams({ messageId, editWidget, jumpId: messageId && nextJump() });
      return;
    }
    const space = spaces.find((space) => space.id === target.spaceId);
    void openMobileSpace(target.spaceId, () => {
      const params = { ...(messageId && { messageId }), ...(editWidget && { editWidget }) };
      openChat(
        "groupId" in target
          ? {
              pathname: "/group-thread",
              params: {
                ...params,
                groupId: target.groupId,
                name: space?.groups.find((group) => group.id === target.groupId)?.name ?? "",
              },
            }
          : {
              pathname: "/thread",
              params: {
                ...params,
                botId: target.botId,
                name: space?.bots.find((bot) => bot.id === target.botId)?.name ?? "",
              },
            },
      );
    });
  };
}

export function HomeWidgetViewer({
  id,
  source,
  onClose,
}: {
  id: string;
  source?: Source;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const open = useWidgetConversation(source?.target);
  const state = useSyncExternalStore(homeWidgetLibrary.subscribe, homeWidgetLibrary.state);
  const library = state.kind === "ready" ? state.value : null;
  const card = library?.widgets.find((card) => card.id === id);
  const [picked, setPicked] = useState(source?.block.artifactId);
  useEffect(() => {
    if (source) void refreshHomeWidgetLibrary();
  }, [id, source?.block.artifactId]);
  useEffect(() => {
    if (library && !card && !source) onClose();
  }, [library, card, source, onClose]);
  const title = card ? homeCardTitle(card) : (source?.block.title ?? t("iOS widgets"));
  const versions = card?.versions ?? [];
  const drawing = picked ? versions.find((version) => version.artifactId === picked) : versions[0];
  const conversation = card && widgetConversation(card, drawing, false);
  const edit = card && widgetConversation(card, drawing, true);
  const show = HAS_HOME_WIDGET && card && !card.shown;
  const remove = async () => {
    try {
      await rpc("homeWidget/remove", { id });
      onClose();
      reloadHomeWidget();
      void refreshHomeWidgetLibrary();
      void refreshHomeWidgets();
    } catch {
      await refreshHomeWidgetLibrary();
      const latest = homeWidgetLibrary.state();
      if (
        latest.kind === "ready" &&
        latest.value &&
        !latest.value.widgets.some((widget) => widget.id === id)
      )
        return;
      Alert.alert(t("Could not complete action"), t("Try again."));
    }
  };
  const confirm = () =>
    Alert.alert(
      t("Delete “{name}”?", { name: title }),
      card?.shown
        ? t("On the Home Screen, content chosen by {bot} will replace it.", {
            bot: library?.primaryBot?.name ?? t("Bot"),
          })
        : undefined,
      [
        { text: t("Cancel"), style: "cancel" },
        { text: t("Delete"), style: "destructive", onPress: remove },
      ],
    );

  return (
    <WidgetViewer
      title={title}
      subtitle={card && !card.isDefault ? (card.botName ?? undefined) : undefined}
      onClose={onClose}
      versions={
        versions.length > 1 && drawing ? (
          <LibraryVersionMenu
            entry={{
              name: title,
              versions: versions.map(({ artifactId, createdAt }) => ({
                id: artifactId,
                createdAt,
              })),
            }}
            shown={drawing.artifactId}
            round
            onSelect={setPicked}
          >
            <ViewerHeaderIcon symbol="versions" />
          </LibraryVersionMenu>
        ) : null
      }
      onShowInConversation={conversation ? () => open(conversation) : undefined}
      onDelete={card && !card.isDefault ? confirm : undefined}
    >
      <View style={{ flex: 1, paddingHorizontal: sizes.stackXs, alignItems: "center" }}>
        <View style={{ flex: 1 }} />
        <View style={{ width: "100%", maxWidth: space.block }}>
          {picked && drawing ? (
            <DrawingPreview key={picked} target={drawing} artifactId={picked} />
          ) : source ? (
            <DrawingPreview target={source.target} artifactId={source.block.artifactId} />
          ) : (
            <HomeWidgetPreview html={card?.html} />
          )}
        </View>
        <View style={{ flex: 2 }} />
        <View
          style={{
            alignSelf: "stretch",
            gap: sizes.linkIconInset,
            paddingBottom: sizes.linkIconInset,
          }}
        >
          {show ? <HomeWidgetLine id={id} closeViewer={onClose} /> : null}
          {edit ? (
            <CapsuleButton
              label={t("Edit")}
              kind={show ? "secondary" : "primary"}
              height={show ? sizes.mobileAction : sizes.primaryButton}
              onPress={() => {
                onClose();
                open(edit);
              }}
            />
          ) : null}
        </View>
      </View>
    </WidgetViewer>
  );
}
