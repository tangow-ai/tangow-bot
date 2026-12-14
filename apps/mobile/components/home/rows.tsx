import type { SearchHit, SpaceBot, SpaceGroup } from "@tangow/contracts";
import { sizes } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import type { MobileBot, MobileGroup } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { formatThreadTime } from "../../lib/inbox";
import type { InboxSection } from "../../lib/inbox-spaces";
import { useMobileTokens, useThemedStyles } from "../../lib/native";
import { previewSnippet } from "../../lib/preview";
import { rosterMuted } from "../../lib/shared-bot";
import { BotAvatar } from "../bot-avatar";
import { NativeMenu } from "../native-menu";
import { NativeSymbol } from "../native-symbol";
import { SectionIcon } from "../section-icon";
import { createHomeStyles, SECTION_OBJECT_SIZE } from "./styles";

function ConversationRow({
  title,
  preview,
  avatar,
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
  preview: string;
  /** A DM has its bot's avatar; a channel has none and its text lines up under its section's name. */
  avatar: ReactNode | null;
  time?: string | null;
  unread?: boolean;
  /** Its notifications are silenced for this person: the name reads quieter. */
  muted?: boolean;
  /** A hairline above it, when another row sits right above. */
  separated?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
}) {
  const styles = useThemedStyles(createHomeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.row,
        !avatar && styles.rowChannel,
        pressed && styles.rowPressed,
      ]}
    >
      {separated ? (
        <View
          style={[
            styles.separator,
            avatar ? styles.separatorUnderAvatar : styles.separatorUnderText,
          ]}
        />
      ) : null}
      {avatar}
      {unread && !avatar ? (
        <View accessibilityElementsHidden style={[styles.gutterDot, styles.rowGutterDot]} />
      ) : null}
      <View style={styles.rowBody}>
        <View style={styles.titleRow}>
          <Text
            style={[styles.name, muted && styles.nameMuted]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
          {unread && avatar ? <View accessibilityElementsHidden style={styles.unreadDot} /> : null}
          {time ? (
            <Text
              accessibilityElementsHidden
              style={[styles.time, unread && styles.timeUnread]}
              numberOfLines={1}
            >
              {time}
            </Text>
          ) : null}
        </View>
        <Text style={styles.status} numberOfLines={1}>
          {preview}
        </Text>
      </View>
    </Pressable>
  );
}

export function SearchRow({ hit, onPress }: { hit: SearchHit; onPress: () => void }) {
  const styles = useThemedStyles(createHomeStyles);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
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
  const preview = previewSnippet(bot.preview, 40) || bot.title || t("No messages yet");
  const time = bot.updatedAt ? formatThreadTime(bot.updatedAt) : "";
  // Spelled out because an explicit label replaces the one built from the row's children.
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
      preview={preview}
      time={time}
      unread={bot.unread}
      separated={separated}
      accessibilityLabel={label}
      accessibilityHint={
        onLongPress ? t("Long press to pin, move, or silence notifications") : undefined
      }
      onPress={onPress}
      onLongPress={onLongPress}
      avatar={
        <BotAvatar
          character={bot.avatarCharacter}
          status={bot.status}
          muted={rosterMuted(bot)}
          size={sizes.mobileStack}
        />
      }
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
  const preview =
    previewSnippet(group.preview, 40) || group.members.map((member) => member.name).join(", ");
  const time = group.updatedAt ? formatThreadTime(group.updatedAt) : "";
  return (
    <ConversationRow
      title={group.name}
      preview={preview}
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
      avatar={null}
    />
  );
}

/**
 * A section's header: its object, its name and a chevron. A tap folds it; on a named section of the
 * current space a long press opens its menu. A zone (Pinned, Other) has no object and no menu.
 */
export function SectionHeader({
  title,
  section,
  underSpace,
  editable,
  onToggle,
  onEdit,
  onEditAll,
}: {
  title: string;
  section: InboxSection;
  underSpace?: boolean;
  /** Only the current space's named sections can be edited from here. */
  editable: boolean;
  onToggle: () => void;
  onEdit: (sectionId: string) => void;
  onEditAll: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createHomeStyles);
  const tokens = useMobileTokens();
  const named = section.zone === "named";
  const folded = !!section.collapsed;
  const name =
    section.zone === "pinned" ? t("Pinned") : section.zone === "unassigned" ? t("Other") : title;
  const sectionId = section.id;
  const content = (
    <>
      {named ? <SectionIcon id={section.icon} size={SECTION_OBJECT_SIZE} /> : null}
      <Text style={styles.sectionName} numberOfLines={1}>
        {name}
      </Text>
      {section.hiddenUnread ? (
        <View accessibilityElementsHidden style={styles.headerUnreadDot} />
      ) : null}
      <Animated.View
        style={{
          marginLeft: section.hiddenUnread ? undefined : "auto",
          transform: [{ rotate: folded ? "-90deg" : "0deg" }],
          transitionProperty: "transform",
          transitionDuration: 200,
        }}
      >
        <NativeSymbol
          ios="chevron.down"
          android="chevron-down"
          size={14}
          weight="semibold"
          color={tokens.mutedForeground}
        />
      </Animated.View>
    </>
  );
  const headerStyle = [styles.sectionHeader, !named && styles.sectionHeaderZone];
  const wrapStyle = [
    styles.sectionBlock,
    underSpace && styles.sectionUnderSpace,
    folded && styles.sectionBlockFolded,
  ];
  if (!editable || !sectionId) {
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
      <NativeMenu
        title={name}
        accessibilityLabel={name}
        accessibilityExpanded={!folded}
        accessibilityActions={[{ name: "edit", label: t("Edit section") }]}
        onAccessibilityAction={() => onEdit(sectionId)}
        onPrimaryAction={onToggle}
        actions={[
          { label: t("Edit section"), systemImage: "pencil", onPress: () => onEdit(sectionId) },
          { label: t("Edit sections"), systemImage: "list.bullet", onPress: onEditAll },
        ]}
        style={headerStyle}
      >
        {content}
      </NativeMenu>
    </View>
  );
}
