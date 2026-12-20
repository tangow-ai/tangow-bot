import type { SearchHit, SpaceBot, SpaceGroup } from "@tangow/contracts";
import { BOTS_SECTION_ICON } from "@tangow/contracts";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import type { MobileBot, MobileGroup } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { formatThreadTime } from "../../lib/inbox";
import type { InboxSection } from "../../lib/inbox-spaces";
import { useMobileTokens, useThemedStyles } from "../../lib/native";
import type { MenuAction } from "../../lib/native-menu";
import { previewSnippet } from "../../lib/preview";
import { rosterMuted } from "../../lib/shared-bot";
import { BotAvatar } from "../bot-avatar";
import { NativeMenu } from "../native-menu";
import { NativeSymbol } from "../native-symbol";
import { SectionIcon } from "../section-icon";
import { createHomeStyles, ROW_MARK_SIZE, SECTION_OBJECT_SIZE } from "./styles";

function ConversationRow({
  title,
  mark,
  time,
  unread,
  muted,
  separated,
  onPress,
  onLongPress,
  accessibilityLabel,
  accessibilityHint,
}: {
  title: string;
  /** A bot's face; a channel's mark is a #. */
  mark: ReactNode | null;
  time?: string | null;
  unread?: boolean;
  /** Its notifications are silenced for this person: the row reads quieter and never bold. */
  muted?: boolean;
  /** A hairline above it, when another row sits right above. */
  separated?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
}) {
  const styles = useThemedStyles(createHomeStyles);
  // Bold says new; a silenced chat stays quiet even then.
  const fresh = unread && !muted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      {separated ? <View style={styles.separator} /> : null}
      <View style={[styles.mark, muted && styles.markMuted]}>
        {mark ?? (
          <Text accessibilityElementsHidden style={[styles.hash, fresh && styles.inkUnread]}>
            #
          </Text>
        )}
      </View>
      <View style={[styles.rowBody, styles.titleRow]}>
        <Text
          style={[styles.name, fresh && styles.nameUnread, muted && styles.nameMuted]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
        {time ? (
          <Text
            accessibilityElementsHidden
            style={[styles.time, fresh && styles.inkUnread, muted && styles.timeMuted]}
            numberOfLines={1}
          >
            {time}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export function SearchRow({ hit, onPress }: { hit: SearchHit; onPress: () => void }) {
  const styles = useThemedStyles(createHomeStyles);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.searchRow, pressed && styles.rowPressed]}
    >
      <View style={styles.rowBody}>
        <View style={styles.searchRowTop}>
          <Text style={styles.name} numberOfLines={1}>
            {hit.title}
          </Text>
          <Text style={styles.searchRowKind}>{hit.kind}</Text>
        </View>
        <Text style={styles.searchRowSnippet} numberOfLines={2}>
          {hit.groupName ?? hit.botName} · {hit.snippet}
        </Text>
      </View>
    </Pressable>
  );
}

export function BotRow({
  bot,
  separated,
  onPress,
  onLongPress,
}: {
  bot: MobileBot | SpaceBot;
  separated?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { t } = useI18n();
  const snippet = previewSnippet(bot.preview, 40);
  const preview = snippet || bot.title || t("No messages yet");
  // Without a message the time would date nothing.
  const time = snippet && bot.updatedAt ? formatThreadTime(bot.updatedAt) : "";
  // Spelled out because an explicit label replaces the one built from the row's children; it
  // still reads the last message, which the row no longer shows.
  const label = [
    bot.name,
    rosterMuted(bot) ? t("notifications silenced") : null,
    bot.unread ? t("unread") : null,
    time,
    preview,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <ConversationRow
      title={bot.name}
      time={time}
      unread={bot.unread}
      muted={rosterMuted(bot)}
      separated={separated}
      accessibilityLabel={label}
      accessibilityHint={
        onLongPress ? t("Long press to pin, move, or silence notifications") : undefined
      }
      onPress={onPress}
      onLongPress={onLongPress}
      mark={<BotAvatar character={bot.avatarCharacter} status={bot.status} size={ROW_MARK_SIZE} />}
    />
  );
}

export function GroupRow({
  group,
  separated,
  onPress,
  onLongPress,
}: {
  group: MobileGroup | SpaceGroup;
  separated?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { t } = useI18n();
  const snippet = previewSnippet(group.preview, 40);
  const preview = snippet || t("No messages yet");
  const time = snippet && group.updatedAt ? formatThreadTime(group.updatedAt) : "";
  return (
    <ConversationRow
      title={group.name}
      time={time}
      unread={group.unread}
      muted={group.muted}
      separated={separated}
      accessibilityLabel={[group.name, group.unread ? t("unread") : null, time, preview]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={
        onLongPress ? t("Long press to pin, move, or silence notifications") : undefined
      }
      onPress={onPress}
      onLongPress={onLongPress}
      mark={null}
    />
  );
}

/**
 * A section's header: its object, its name and a chevron. A tap folds it; on a named section of the
 * current space a long press opens its menu. Pinned and Other have no object; no zone has a menu.
 */
export function SectionHeader({
  title,
  section,
  editable,
  onToggle,
  onEdit,
  onEditAll,
  onDirectMessages,
}: {
  title: string;
  section: InboxSection;
  /** Only the current space's sections can be edited from here. */
  editable: boolean;
  onToggle: () => void;
  onEdit: (sectionId: string) => void;
  onEditAll: () => void;
  onDirectMessages: (hidden: boolean) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createHomeStyles);
  const tokens = useMobileTokens();
  const folded = !!section.collapsed;
  const name =
    section.zone === "pinned"
      ? t("Pinned")
      : section.zone === "unassigned"
        ? t("Other")
        : section.zone === "bots"
          ? t("Direct messages")
          : title;
  const sectionId = section.id;
  const hasObject = section.zone === "named" || section.zone === "bots";
  const content = (
    <>
      {hasObject ? (
        <SectionIcon
          id={section.zone === "bots" ? BOTS_SECTION_ICON : section.icon}
          size={SECTION_OBJECT_SIZE}
        />
      ) : null}
      <Text style={styles.sectionName} numberOfLines={1}>
        {name}
      </Text>
      {section.hiddenUnread ? (
        <View accessibilityElementsHidden style={styles.headerUnreadDot} />
      ) : null}
      <Animated.View
        style={[
          styles.chevron,
          {
            marginLeft: section.hiddenUnread ? undefined : "auto",
            transform: [{ rotate: folded ? "-90deg" : "0deg" }],
            transitionProperty: "transform",
            transitionDuration: 200,
          },
        ]}
      >
        <NativeSymbol
          ios="chevron.down"
          android="chevron-down"
          size={14}
          weight="medium"
          color={tokens.mutedForeground}
        />
      </Animated.View>
    </>
  );
  const headerStyle = [styles.sectionHeader, !hasObject && styles.sectionHeaderZone];
  const wrapStyle = styles.sectionBlock;
  const directMessagesAction: MenuAction | null =
    section.directMessages === "hide"
      ? {
          label: t("Hide direct messages"),
          systemImage: "eye.slash",
          onPress: () => onDirectMessages(true),
        }
      : section.directMessages === "show"
        ? {
            label: t("Show direct messages"),
            systemImage: "eye",
            onPress: () => onDirectMessages(false),
          }
        : null;
  if (!sectionId && directMessagesAction) {
    return (
      <View style={wrapStyle}>
        <NativeMenu
          title={name}
          disabled={!editable}
          accessibilityLabel={name}
          accessibilityExpanded={!folded}
          accessibilityActions={
            editable ? [{ name: "directMessages", label: directMessagesAction.label }] : undefined
          }
          onAccessibilityAction={directMessagesAction.onPress}
          onPrimaryAction={onToggle}
          actions={[
            directMessagesAction,
            { label: t("Edit sections"), systemImage: "list.bullet", onPress: onEditAll },
          ]}
          style={headerStyle}
        >
          {content}
        </NativeMenu>
      </View>
    );
  }
  if (!sectionId) {
    return (
      <View style={wrapStyle}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          accessibilityState={{ expanded: !folded }}
          onPress={onToggle}
          style={headerStyle}
        >
          {content}
        </Pressable>
      </View>
    );
  }
  return (
    <View style={wrapStyle}>
      {/* Mounted for every named section and only turned off outside the current space: swapping
          in the native menu when a swipe makes the space current would relayout the row for a frame. */}
      <NativeMenu
        title={name}
        disabled={!editable}
        accessibilityLabel={name}
        accessibilityExpanded={!folded}
        accessibilityActions={editable ? [{ name: "edit", label: t("Edit section") }] : undefined}
        onAccessibilityAction={() => onEdit(sectionId)}
        onPrimaryAction={onToggle}
        actions={[
          { label: t("Edit section"), systemImage: "pencil", onPress: () => onEdit(sectionId) },
          { label: t("Edit sections"), systemImage: "list.bullet", onPress: onEditAll },
          ...(directMessagesAction ? [directMessagesAction] : []),
        ]}
        style={headerStyle}
      >
        {content}
      </NativeMenu>
    </View>
  );
}
