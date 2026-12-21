import { Text, useWindowDimensions, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useI18n } from "../../lib/i18n";
import type { InboxSpace } from "../../lib/inbox-spaces";
import { canDeleteInboxSpace } from "../../lib/inbox-spaces";
import { ALL_SPACES } from "../../lib/library";
import { useThemedStyles } from "../../lib/native";
import type { MenuAction } from "../../lib/native-menu";
import { ringDistance, ringIndex } from "../../lib/space-pager";
import { NativeMenu } from "../native-menu";
import {
  createHomeStyles,
  HEADER_TITLE_INSET,
  PAGE_DOT,
  PAGE_DOT_CURRENT,
  SPACE_NAME_MAX_SCALE,
} from "./styles";
import type { HomeSpacePage } from "./use-home-list";

/** A space that is neither shown nor waiting on the person recedes. */
const IDLE_DOT_OPACITY = 0.22;

/**
 * The header's centre: the shown page's name over one dot per page, a space each and then All
 * spaces. The dots follow the pager's `position` (in pages, round the loop), so the pill slides under the finger. A
 * tap on the name opens the spaces menu, in the pages' order, with "Delete space" when the shown
 * space allows it.
 */
export function SpaceSwitcher({
  space,
  pages,
  position,
  all,
  disabled,
  onChoose,
  onDelete,
}: {
  space: InboxSpace;
  pages: HomeSpacePage[];
  position: SharedValue<number>;
  /** Whether the All spaces page is shown, `space` being then the inbox's. */
  all: boolean;
  disabled: boolean;
  /** A space's id, or `ALL_SPACES`. */
  onChoose: (id: string) => void;
  onDelete: (space: InboxSpace) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createHomeStyles);
  const { width } = useWindowDimensions();
  const index = pages.findIndex((page) => page.id === space.id);
  const several = pages.length > 1 && index >= 0;
  const actions: MenuAction[] =
    canDeleteInboxSpace(space) && !all
      ? [{ label: t("Delete space"), destructive: true, onPress: () => onDelete(space) }]
      : [];
  const title = all ? t("All spaces") : space.name;
  const nameWidth = width - 2 * HEADER_TITLE_INSET;
  const pageNames = several
    ? [...pages, { id: ALL_SPACES, name: t("All spaces") }].map(({ id, name }) => ({ id, name }))
    : [];
  const name = (
    <View style={[styles.spaceName, several ? { width: nameWidth } : { maxWidth: nameWidth }]}>
      <Text
        style={[styles.spaceTitle, several && styles.spaceTitleSizer]}
        numberOfLines={1}
        maxFontSizeMultiplier={SPACE_NAME_MAX_SCALE}
      >
        {title}
      </Text>
      {/* Drawn over the line above, the name switches on the UI thread as the pager crosses halfway. */}
      {pageNames.map((page, pageIndex) => (
        <PageName
          key={page.id}
          name={page.name}
          index={pageIndex}
          count={pageNames.length}
          position={position}
        />
      ))}
      {several ? (
        <View style={styles.pageDots}>
          {pageNames.map((page, pageIndex) => (
            <PageDot key={page.id} index={pageIndex} count={pageNames.length} position={position} />
          ))}
        </View>
      ) : null}
    </View>
  );
  return (
    <View pointerEvents="box-none" style={styles.spaceSwitcher}>
      {several || actions.length > 0 ? (
        <NativeMenu
          compact
          title={title}
          accessibilityLabel={title}
          accessibilityValue={
            several && !all
              ? t("Space {index} of {count}", { index: index + 1, count: pages.length })
              : undefined
          }
          disabled={disabled}
          {...(several
            ? {
                options: [
                  ...pages.map((page) => ({
                    value: page.id,
                    label: page.name,
                    news: page.unread,
                  })),
                  { value: ALL_SPACES, label: t("All spaces") },
                ],
                selected: all ? ALL_SPACES : space.id,
                onSelect: (id: string) => {
                  if (id !== (all ? ALL_SPACES : space.id)) onChoose(id);
                },
                actions,
              }
            : { actions })}
        >
          {name}
        </NativeMenu>
      ) : (
        <View accessible accessibilityRole="header">
          {name}
        </View>
      )}
    </View>
  );
}

function PageName({
  name,
  index,
  count,
  position,
}: {
  name: string;
  index: number;
  count: number;
  position: SharedValue<number>;
}) {
  const styles = useThemedStyles(createHomeStyles);
  const shown = useAnimatedStyle(() => ({
    opacity: ringIndex(Math.round(position.get()), count) === index ? 1 : 0,
  }));
  return (
    <Animated.Text
      style={[styles.spaceTitle, styles.spaceTitleOver, shown]}
      numberOfLines={1}
      maxFontSizeMultiplier={SPACE_NAME_MAX_SCALE}
    >
      {name}
    </Animated.Text>
  );
}

function PageDot({
  index,
  count,
  position,
}: {
  index: number;
  count: number;
  position: SharedValue<number>;
}) {
  const styles = useThemedStyles(createHomeStyles);
  // Two neighbouring dots share the widening, so the row keeps its width while it slides.
  const follow = useAnimatedStyle(() => {
    const shown = Math.max(0, 1 - ringDistance(position.get(), index, count));
    return {
      width: PAGE_DOT + (PAGE_DOT_CURRENT - PAGE_DOT) * shown,
      opacity: IDLE_DOT_OPACITY + (1 - IDLE_DOT_OPACITY) * shown,
    };
  });
  return <Animated.View style={[styles.pageDot, follow]} />;
}
