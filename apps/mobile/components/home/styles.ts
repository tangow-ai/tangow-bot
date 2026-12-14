import { sizes } from "@tangow/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens, resolveMobileAppearance } from "../../lib/appearance";
import { native } from "../../lib/native";
import { shadowsForAppearance } from "../../lib/theme";
import { nativeTextStyle } from "../../lib/typography";

/** The screen margin, a section's object, and the gap between the object and its name. */
const MARGIN = 16;
const SECTION_OBJECT = 26;
const SECTION_GAP = 8;
const ROW_GAP = 14;
const UNREAD_DOT = 7;
/** Where a channel's text starts: under its section's name. */
export const SECTION_TEXT_INSET = MARGIN + SECTION_OBJECT + SECTION_GAP;
/** Where a DM's text starts: after its avatar. */
const AVATAR_TEXT_INSET = MARGIN + sizes.mobileStack + ROW_GAP;
export const SECTION_OBJECT_SIZE = SECTION_OBJECT;

export function createHomeStyles() {
  const tokens = mobileTokens();
  const shadows = shadowsForAppearance(resolveMobileAppearance());
  const nameText = nativeTextStyle("rowName", { size: 18, weight: 600 });
  return StyleSheet.create({
    screen: {
      flex: 1,
    },
    centered: {
      alignItems: "center",
      justifyContent: "center",
    },
    top: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 10,
    },
    // One glass capsule holds the actions, as the system groups bar buttons.
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      height: 44,
      paddingHorizontal: 2,
      borderRadius: 22,
      boxShadow: shadows.composerRest,
    },
    circleButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    circlePressed: {
      backgroundColor: native.fill,
    },
    avatarPressed: {
      opacity: 0.7,
    },
    largeTitle: {
      color: native.label,
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 10,
      ...nativeTextStyle("largeTitle"),
    },
    searchField: {
      marginHorizontal: 16,
      marginBottom: 8,
      minHeight: 44,
      borderRadius: 22,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingLeft: 14,
      // On the ambient light, as the web's phone-width search field: the group plane and its hairline.
      backgroundColor: tokens.group,
      boxShadow: shadows.group,
    },
    searchInput: {
      flex: 1,
      paddingVertical: 10,
      paddingRight: 12,
      textAlignVertical: "center",
      color: native.label,
      fontSize: 17,
      writingDirection: "auto",
    },
    error: {
      color: native.secondaryLabel,
      paddingHorizontal: 20,
      paddingBottom: 8,
    },
    list: {
      flexGrow: 1,
      paddingBottom: 32,
    },
    empty: {
      color: native.secondaryLabel,
      fontSize: 16,
      paddingHorizontal: 20,
      paddingTop: 28,
    },
    emptyCentered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    // Optically centred: a little above the middle, so the short line does not float.
    emptyRaised: {
      gap: 12,
      paddingBottom: 120,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: MARGIN,
      paddingVertical: 12,
      gap: ROW_GAP,
    },
    // A channel has no avatar: its text lines up under its section's name.
    rowChannel: {
      paddingLeft: SECTION_TEXT_INSET,
    },
    separator: {
      position: "absolute",
      top: 0,
      right: 0,
      height: sizes.hairline,
      backgroundColor: tokens.border,
    },
    separatorUnderText: {
      left: SECTION_TEXT_INSET,
    },
    separatorUnderAvatar: {
      left: AVATAR_TEXT_INSET,
    },
    // A channel's unread mark, under the column of the sections' objects.
    gutterDot: {
      position: "absolute",
      left: MARGIN + (SECTION_OBJECT - UNREAD_DOT) / 2,
      width: UNREAD_DOT,
      height: UNREAD_DOT,
      borderRadius: UNREAD_DOT / 2,
      backgroundColor: tokens.foreground,
    },
    rowGutterDot: {
      top: 12 + (nameText.lineHeight - UNREAD_DOT) / 2,
    },
    // A folded section that hides an unread chat says so beside its chevron.
    headerUnreadDot: {
      marginLeft: "auto",
      width: UNREAD_DOT,
      height: UNREAD_DOT,
      borderRadius: UNREAD_DOT / 2,
      backgroundColor: tokens.foreground,
    },
    rowPressed: {
      opacity: 0.55,
    },
    rowBody: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    // Mobile delta (design contract §1.2): the inbox is the one roster read at
    // arm's length, so `rowName`/`rowStatus` run a few points above the shared
    // sidebar sizes.
    name: {
      flexShrink: 1,
      color: tokens.foreground,
      ...nameText,
      writingDirection: "auto",
    },
    nameMuted: {
      color: tokens.mutedForeground,
    },
    status: {
      color: tokens.foregroundSubtle,
      ...nativeTextStyle("rowStatus", { size: 15 }),
      writingDirection: "auto",
    },
    time: {
      marginLeft: "auto",
      color: tokens.foregroundSubtle,
      ...nativeTextStyle("time", { size: 13 }),
    },
    timeUnread: {
      color: tokens.foreground,
    },
    unreadDot: {
      width: UNREAD_DOT,
      height: UNREAD_DOT,
      borderRadius: UNREAD_DOT / 2,
      backgroundColor: tokens.foreground,
    },
    searchRowTop: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    searchRowKind: {
      color: native.secondaryLabel,
      fontSize: 13,
    },
    searchRowSnippet: {
      color: native.secondaryLabel,
      fontSize: 14,
      lineHeight: 19,
      writingDirection: "auto",
    },
    spaceHeading: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    spaceSelect: {
      flex: 1,
      minHeight: 44,
      justifyContent: "center",
    },
    spaceTitle: {
      color: native.label,
      fontSize: 14,
      fontWeight: "600",
      writingDirection: "auto",
    },
    spaceActions: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    recoveryAction: {
      minHeight: 44,
      paddingHorizontal: 20,
      justifyContent: "center",
    },
    // 24 pt above a section, 12 below a folded one, none between it and its rows.
    sectionBlock: {
      paddingTop: 24,
    },
    // Under a folded section the next one sits closer: 12 pt instead of 24.
    sectionBlockFolded: {
      marginBottom: -12,
    },
    // A section right under its space's name, with no chat between them, stays with it.
    sectionUnderSpace: {
      paddingTop: 0,
    },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 44,
      paddingHorizontal: MARGIN,
      gap: SECTION_GAP,
    },
    // A zone has no object: its label starts where a named section's name does.
    sectionHeaderZone: {
      paddingLeft: SECTION_TEXT_INSET,
    },
    sectionName: {
      flexShrink: 1,
      color: tokens.foreground,
      ...nativeTextStyle("title", { size: 20, weight: 700 }),
      writingDirection: "auto",
    },
  });
}
