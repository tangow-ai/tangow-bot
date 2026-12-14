import { Text, useWindowDimensions, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, withSpring } from "react-native-reanimated";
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

/** The current dot widens into a pill and settles without overshoot. */
const SETTLE = { duration: 400, dampingRatio: 1, reduceMotion: ReduceMotion.System };
/** A space that is neither shown nor waiting on the person recedes. */
const IDLE_DOT_OPACITY = 0.22;

/**
 * The header's centre: the current space's name over one dot per space. A tap on the name opens the
 * spaces menu, with "Delete space" when the shown space allows it.
 */
export function SpaceSwitcher({
  space,
  pages,
  disabled,
  onChoose,
  onDelete,
}: {
  space: InboxSpace;
  pages: HomeSpacePage[];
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
  const name = (
    <View style={[styles.spaceName, { maxWidth: width - 2 * HEADER_TITLE_INSET }]}>
      <Text
        style={styles.spaceTitle}
        numberOfLines={1}
        maxFontSizeMultiplier={SPACE_NAME_MAX_SCALE}
      >
        {space.name}
      </Text>
      {several ? (
        <View style={styles.pageDots}>
          {pages.map((page) => (
            <PageDot key={page.id} current={page.id === space.id} unread={page.unread} />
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
                options: pages.map((page) => ({ value: page.id, label: page.name })),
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

function PageDot({ current, unread }: { current: boolean; unread: boolean }) {
  const styles = useThemedStyles(createHomeStyles);
  const widen = useAnimatedStyle(() => ({
    width: withSpring(current ? PAGE_DOT_CURRENT : PAGE_DOT, SETTLE),
  }));
  return (
    <Animated.View
      style={[styles.pageDot, { opacity: current || unread ? 1 : IDLE_DOT_OPACITY }, widen]}
    />
  );
}
