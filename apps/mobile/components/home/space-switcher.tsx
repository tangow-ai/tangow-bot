import { Text, useWindowDimensions, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useI18n } from "../../lib/i18n";
import type { InboxSpace } from "../../lib/inbox-spaces";
import { canDeleteInboxSpace } from "../../lib/inbox-spaces";
import { useThemedStyles } from "../../lib/native";
import type { MenuAction } from "../../lib/native-menu";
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
 * The header's centre: the shown space's name over one dot per space. The dots follow the pager's
 * `position` (in pages), so the pill slides under the finger. A tap on the name opens the spaces menu,
 * with "Delete space" when the shown space allows it.
 */
export function SpaceSwitcher({
  space,
  pages,
  position,
  disabled,
  onChoose,
  onDelete,
}: {
  space: InboxSpace;
  pages: HomeSpacePage[];
  position: SharedValue<number>;
  disabled: boolean;
  onChoose: (spaceId: string) => void;
  onDelete: (space: InboxSpace) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createHomeStyles);
  const { width } = useWindowDimensions();
  const index = pages.findIndex((page) => page.id === space.id);
  const several = pages.length > 1 && index >= 0;
  const actions: MenuAction[] = canDeleteInboxSpace(space)
    ? [{ label: t("Delete space"), destructive: true, onPress: () => onDelete(space) }]
    : [];
  const nameWidth = width - 2 * HEADER_TITLE_INSET;
  const name = (
    <View style={[styles.spaceName, several ? { width: nameWidth } : { maxWidth: nameWidth }]}>
      <Text
        style={[styles.spaceTitle, several && styles.spaceTitleSizer]}
        numberOfLines={1}
        maxFontSizeMultiplier={SPACE_NAME_MAX_SCALE}
      >
        {space.name}
      </Text>
      {/* Drawn over the line above, the name switches on the UI thread as the pager crosses halfway. */}
      {several
        ? pages.map((page, pageIndex) => (
            <PageName key={page.id} name={page.name} index={pageIndex} position={position} />
          ))
        : null}
      {several ? (
        <View style={styles.pageDots}>
          {pages.map((page, pageIndex) => (
            <PageDot key={page.id} index={pageIndex} position={position} />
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
          title={space.name}
          accessibilityLabel={space.name}
          accessibilityValue={
            several
              ? t("Space {index} of {count}", { index: index + 1, count: pages.length })
              : undefined
          }
          disabled={disabled}
          {...(several
            ? {
                options: pages.map((page) => ({
                  value: page.id,
                  label: page.name,
                  news: page.unread,
                })),
                selected: space.id,
                onSelect: (id: string) => {
                  if (id !== space.id) onChoose(id);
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
  position,
}: {
  name: string;
  index: number;
  position: SharedValue<number>;
}) {
  const styles = useThemedStyles(createHomeStyles);
  const shown = useAnimatedStyle(() => ({
    opacity: Math.round(position.get()) === index ? 1 : 0,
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

function PageDot({ index, position }: { index: number; position: SharedValue<number> }) {
  const styles = useThemedStyles(createHomeStyles);
  // Two neighbouring dots share the widening, so the row keeps its width while it slides.
  const follow = useAnimatedStyle(() => {
    const shown = Math.max(0, 1 - Math.abs(position.get() - index));
    return {
      width: PAGE_DOT + (PAGE_DOT_CURRENT - PAGE_DOT) * shown,
      opacity: IDLE_DOT_OPACITY + (1 - IDLE_DOT_OPACITY) * shown,
    };
  });
  return <Animated.View style={[styles.pageDot, follow]} />;
}
