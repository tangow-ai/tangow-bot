import type { ReactElement, ReactNode, Ref } from "react";
import { Fragment, useCallback, useImperativeHandle, useRef, useState } from "react";
import type { LayoutChangeEvent, RefreshControlProps } from "react-native";
import { Pressable, Text, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { stuckSpaceIndex } from "../../lib/all-spaces";
import { useI18n } from "../../lib/i18n";
import type { InboxBlock } from "../../lib/inbox-spaces";
import { useMobileTokens, useResolvedAppearance, useThemedStyles } from "../../lib/native";
import { ThreadScrollEdge } from "../ambient-background";
import { NativeSymbol } from "../native-symbol";
import { createHomeStyles, SECTION_SPACING, SPACE_GAP_FOLDED, SPACE_GAP_OPEN } from "./styles";
import type { HomeSpacePage } from "./use-home-list";

/**
 * All spaces, Home's last page: every space in turn under its name, in one list that runs under the
 * header. The name of the space whose chats scroll under the header stays below it, pushed up by the
 * next one; a tap on a name folds that space.
 */
export function AllSpacesList({
  ref,
  width,
  pager,
  pages,
  topHeight,
  bottomInset,
  refreshControl,
  renderBlock,
  onToggle,
}: {
  /** Brings the list back to its start, as the pager's copy of this page shows it. */
  ref?: Ref<{ scrollToTop: () => void }>;
  width: number;
  /** Its place in Home's pager, so its edge stays still while the page slides. */
  pager: { index: number; position: SharedValue<number> };
  pages: HomeSpacePage[];
  /** The floating header's height: the list starts below it and the stuck name sits under it. */
  topHeight: number;
  bottomInset: number;
  refreshControl: ReactElement<RefreshControlProps>;
  renderBlock: (block: InboxBlock) => ReactNode;
  onToggle: (spaceId: string) => void;
}) {
  const styles = useThemedStyles(createHomeStyles);
  const appearance = useResolvedAppearance();
  const scrolled = useSharedValue(0);
  // Where each name reaches the header, in scroll offsets, and a name's height.
  const tops = useSharedValue<number[]>([]);
  const titleHeight = useSharedValue(0);
  const topsRef = useRef<number[]>([]);
  const [stuck, setStuck] = useState(-1);
  const [stuckHeight, setStuckHeight] = useState(0);

  const list = useAnimatedRef<Animated.ScrollView>();
  useImperativeHandle(ref, () => ({
    scrollToTop: () => list.current?.scrollTo({ y: 0, animated: false }),
  }));
  // Folded from over the list, a space keeps its name where it was, under the header, instead of
  // the list closing up beneath it.
  const foldStuck = (spaceId: string) => {
    const top = topsRef.current[pages.findIndex((page) => page.id === spaceId)];
    onToggle(spaceId);
    if (top === undefined) return;
    scheduleOnUI(() => {
      "worklet";
      scrollTo(list, 0, top, false);
    });
  };

  const onScroll = useAnimatedScrollHandler((event) => {
    scrolled.set(event.contentOffset.y);
  });
  useAnimatedReaction(
    () => stuckSpaceIndex(tops.get(), scrolled.get()),
    (index, previous) => {
      if (index !== previous) scheduleOnRN(setStuck, index);
    },
  );
  // The next name pushes the stuck one up as it arrives, as the system's list headers do. Both are
  // drawn over the fade, which would otherwise hide the next name as it comes.
  const nextTop = useDerivedValue(() => {
    const next = tops.get()[stuckSpaceIndex(tops.get(), scrolled.get()) + 1];
    return next === undefined ? Number.POSITIVE_INFINITY : next - scrolled.get();
  });
  const pushed = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.min(0, nextTop.get() - titleHeight.get()) }],
  }));
  const arriving = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.min(nextTop.get(), 10_000) }],
  }));

  const measure = useCallback(
    (index: number) => (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout;
      topsRef.current[index] = y - topHeight;
      tops.set(topsRef.current.slice(0, pages.length));
      titleHeight.set(height);
      setStuckHeight(height);
    },
    [pages.length, topHeight],
  );

  const stuckPage = pages[stuck];
  const nextPage = pages[stuck + 1];
  const edge = stuckPage ? stuckHeight + 8 + 40 : 24;
  return (
    <View style={{ width }}>
      <Animated.ScrollView
        ref={list}
        onScroll={onScroll}
        scrollEventThrottle={16}
        indicatorStyle={appearance === "dark" ? "white" : "black"}
        contentContainerStyle={[
          styles.list,
          { paddingTop: topHeight, paddingBottom: bottomInset + SECTION_SPACING },
        ]}
        scrollIndicatorInsets={{ top: topHeight }}
        // iOS would add the safe area on top, which `topHeight` already holds.
        automaticallyAdjustsScrollIndicatorInsets={false}
        refreshControl={refreshControl}
      >
        {pages.map((page, index) => {
          const previous = pages[index - 1];
          return (
            <Fragment key={page.id}>
              {/* A folded space sits right under the last one; an open one leaves a gap. */}
              <View
                style={{
                  height: !previous ? 0 : previous.fold.folded ? SPACE_GAP_FOLDED : SPACE_GAP_OPEN,
                }}
              />
              <SpaceTitle page={page} onLayout={measure(index)} onToggle={onToggle} />
              {page.fold.folded
                ? null
                : page.listData.map((block) => <View key={block.key}>{renderBlock(block)}</View>)}
            </Fragment>
          );
        })}
      </Animated.ScrollView>
      {/* The list fades out beneath the header, and beneath the stuck name once there is one. */}
      <ThreadScrollEdge
        height={topHeight + edge}
        solid={topHeight + (stuckPage ? stuckHeight + 8 : 0)}
        page={pager}
      />
      {stuckPage ? (
        // Clipped to the fade: a name pushed out slides under the header, and the next one shows
        // from where the fade starts to hide it.
        <View
          pointerEvents="box-none"
          style={[styles.stuckSpace, { top: topHeight, height: edge }]}
        >
          {/* These stand in for the names in the list, which screen readers keep. */}
          <Animated.View style={[styles.stuckTitle, pushed]}>
            <SpaceTitle page={stuckPage} onToggle={foldStuck} hidden />
          </Animated.View>
          {nextPage ? (
            <Animated.View style={[styles.stuckTitle, arriving]}>
              <SpaceTitle page={nextPage} onToggle={onToggle} hidden />
            </Animated.View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function SpaceTitle({
  page,
  onToggle,
  onLayout,
  hidden,
}: {
  page: HomeSpacePage;
  onToggle: (spaceId: string) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  hidden?: boolean;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createHomeStyles);
  const tokens = useMobileTokens();
  const { folded, news } = page.fold;
  return (
    <Pressable
      onLayout={onLayout}
      accessibilityRole="header"
      accessibilityLabel={news ? `${page.name}, ${t("unread")}` : page.name}
      accessibilityState={{ expanded: !folded }}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : undefined}
      onPress={() => onToggle(page.id)}
      style={[styles.spaceHeading, !folded && styles.spaceHeadingOpen]}
    >
      <Text style={styles.spaceHeadingName} numberOfLines={1}>
        {page.name}
      </Text>
      {/* Folded, a dot says something new waits inside, as on a folded section; the name never
          turns bold. */}
      {news ? <View accessibilityElementsHidden style={styles.headerUnreadDot} /> : null}
      <Animated.View
        style={[
          styles.chevron,
          {
            marginLeft: news ? undefined : "auto",
            transform: [{ rotate: folded ? "-90deg" : "0deg" }],
            transitionProperty: "transform",
            transitionDuration: 200,
          },
        ]}
      >
        <NativeSymbol
          ios="chevron.down"
          android="chevron-down"
          size={15}
          weight="semibold"
          color={tokens.mutedForeground}
        />
      </Animated.View>
    </Pressable>
  );
}
