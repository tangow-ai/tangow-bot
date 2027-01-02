import { radii, sizes } from "@tangow/ui-tokens";
import { StyleSheet } from "react-native";
import { mobileTokens, resolveMobileAppearance } from "../../lib/appearance";
import { native } from "../../lib/native";
import { shadowsForAppearance } from "../../lib/theme";
import { nativeTextStyle } from "../../lib/typography";

/** Home's one column: the margin, the column of section objects, and where every text starts. */
const MARGIN = 16;
export const SECTION_OBJECT_SIZE = 26;
const SECTION_GAP = 8;
const TEXT_INSET = MARGIN + SECTION_OBJECT_SIZE + SECTION_GAP;
/** In a card, each row leads with its mark: a bot's face, or a channel's #; its name follows. */
export const ROW_MARK_SIZE = 40;
const ROW_GAP = 12;
const ROW_TEXT_INSET = MARGIN + ROW_MARK_SIZE + ROW_GAP;
export const SECTION_SPACING = 20;
/** In All spaces, an open space ends well clear of the next name; folded names stack as a list. */
export const SPACE_GAP_OPEN = 52;
export const SPACE_GAP_FOLDED = 0;
const ROW_MIN_HEIGHT = 56;
/** A folded section hiding a new message says so with a dot beside its chevron. */
const UNREAD_DOT = 10;
/** The header's round buttons, and the space name between them. */
export const HEADER_BUTTON = 44;
const HEADER_PADDING_TOP = 8;
const HEADER_PADDING_BOTTOM = 10;
export const HEADER_TITLE_INSET = MARGIN + HEADER_BUTTON + 8;
/** Dynamic Type may grow the space name only this far: it must stay between the two buttons. */
export const SPACE_NAME_MAX_SCALE = 1.3;
/** And a tab's large title, which stays whole on one line, above the voice's pill. */
export const TITLE_MAX_SCALE = 1.4;
export const PAGE_DOT = 6;
export const PAGE_DOT_CURRENT = 16;

export function createHomeStyles() {
  const tokens = mobileTokens();
  const shadows = shadowsForAppearance(resolveMobileAppearance());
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
      paddingHorizontal: MARGIN,
      paddingTop: HEADER_PADDING_TOP,
      paddingBottom: HEADER_PADDING_BOTTOM,
    },
    // One glass capsule holds the actions, as the system groups bar buttons.
    accountButton: {
      width: HEADER_BUTTON,
      height: HEADER_BUTTON,
      borderRadius: HEADER_BUTTON / 2,
      boxShadow: shadows.composerRest,
    },
    accountDisc: {
      backgroundColor: "transparent",
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      height: HEADER_BUTTON,
      paddingHorizontal: 2,
      borderRadius: HEADER_BUTTON / 2,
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
    // A section's rows, grouped on the ambient light as a settings list.
    card: {
      marginHorizontal: MARGIN,
      backgroundColor: tokens.inboxCard,
      borderRadius: radii.mobileGroup,
      boxShadow: shadows.inboxCard,
      overflow: "hidden",
    },
    // Rows with no header above them keep a section's distance from what precedes them.
    cardAlone: {
      marginTop: SECTION_SPACING,
    },
    // One line per chat: its mark, its name, and its time on the right.
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: ROW_MIN_HEIGHT,
      paddingHorizontal: MARGIN,
      // Air above and below the line grows with Dynamic Type, past the minimum height.
      paddingVertical: 8,
      gap: ROW_GAP,
    },
    // Starts where the names do, and runs to the card's edge.
    separator: {
      position: "absolute",
      top: 0,
      left: ROW_TEXT_INSET,
      right: 0,
      height: sizes.hairline,
      backgroundColor: tokens.border,
    },
    mark: {
      width: ROW_MARK_SIZE,
      height: ROW_MARK_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    // A silenced chat's mark fades with its name.
    markMuted: {
      opacity: 0.55,
    },
    hash: {
      color: tokens.foregroundSubtle,
      ...nativeTextStyle("title", { size: 26, leading: 1, weight: 600 }),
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
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    name: {
      flexShrink: 1,
      color: tokens.foreground,
      ...nativeTextStyle("rowName", { size: 17, leading: 22 / 17, weight: 400 }),
      writingDirection: "auto",
    },
    // New for this person: the name in bold, its mark and time in ink.
    nameUnread: {
      fontWeight: "700",
    },
    nameMuted: {
      color: tokens.foregroundSubtle,
    },
    inkUnread: {
      color: tokens.foreground,
    },
    timeMuted: {
      opacity: 0.75,
    },
    time: {
      marginLeft: "auto",
      color: tokens.mutedForeground,
      ...nativeTextStyle("time", { size: 15, leading: 20 / 15 }),
      fontVariant: ["tabular-nums"],
    },
    searchRow: {
      paddingHorizontal: MARGIN,
      paddingVertical: 12,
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
    // The space's name and its page dots, centred between the header's two buttons.
    spaceSwitcher: {
      position: "absolute",
      left: HEADER_TITLE_INSET,
      right: HEADER_TITLE_INSET,
      top: HEADER_PADDING_TOP,
      bottom: HEADER_PADDING_BOTTOM,
      alignItems: "center",
      justifyContent: "center",
    },
    spaceName: {
      alignItems: "center",
      gap: 5,
    },
    spaceTitle: {
      color: tokens.foreground,
      ...nativeTextStyle("title", { size: 17, leading: 22 / 17, weight: 600 }),
      writingDirection: "auto",
    },
    /** Holds the name's line; the pages' names are drawn over it. */
    spaceTitleSizer: {
      opacity: 0,
    },
    spaceTitleOver: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      textAlign: "center",
    },
    pageDots: {
      flexDirection: "row",
      alignItems: "center",
      gap: PAGE_DOT,
    },
    pageDot: {
      height: PAGE_DOT,
      borderRadius: PAGE_DOT / 2,
      backgroundColor: tokens.foreground,
    },
    recoveryAction: {
      minHeight: 44,
      paddingHorizontal: 20,
      justifyContent: "center",
    },
    // 20 pt above every section, folded, empty or not; none between its header and its card.
    sectionBlock: {
      paddingTop: SECTION_SPACING,
    },
    // 44 pt to tap; the object and the name end 10 pt above the card, so the header belongs to it.
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 44,
      paddingTop: 4,
      paddingBottom: 6,
      paddingHorizontal: MARGIN,
      gap: SECTION_GAP,
    },
    // A zone has no object: its name starts where a named section's does.
    sectionHeaderZone: {
      paddingLeft: TEXT_INSET,
    },
    sectionName: {
      flexShrink: 1,
      color: tokens.foreground,
      ...nativeTextStyle("title", { size: 20, leading: 25 / 20, weight: 700 }),
      writingDirection: "auto",
    },
    // A space's name in All spaces, one step above its sections' names.
    spaceHeading: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 48,
      paddingHorizontal: MARGIN,
      gap: SECTION_GAP,
    },
    // Open, closer to its first section than to the space above, so the space reads as one block.
    spaceHeadingOpen: { marginBottom: -12 },
    spaceHeadingName: {
      flexShrink: 1,
      color: tokens.foreground,
      ...nativeTextStyle("title", { size: 28, leading: 34 / 28, weight: 700 }),
      writingDirection: "auto",
    },
    // The name of the space whose chats scroll under the header, held below it.
    stuckSpace: {
      position: "absolute",
      left: 0,
      right: 0,
      overflow: "hidden",
    },
    stuckTitle: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
    },
    chevron: {
      width: 18,
      height: 18,
      alignItems: "center",
      justifyContent: "center",
    },
  });
}
