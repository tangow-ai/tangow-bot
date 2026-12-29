import { radii } from "@tangow/ui-tokens";
import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeOut,
  measure,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance";
import type { InboxSpaceItem } from "../lib/inbox-spaces";
import { native, useThemedStyles } from "../lib/native";
import type { OrganizeGeometry } from "../lib/organize-geometry";
import { landingTop, restingTop, slotAt, stepSlot } from "../lib/organize-geometry";
import type { OrganizeResult } from "../lib/sections";
import { dropSlots, foldSection, organizeDrop, rowId } from "../lib/sections";
import { shadowsForAppearance } from "../lib/theme";
import { NativeSymbol } from "./native-symbol";

const HANDLE_SIZE = 44;
/** The air above a heading, which keeps a section apart from the chats of the one before. */
const HEADING_AIR = 24;
const CHAT_HEIGHT = 48;
const LIFT_SCALE = 1.02;
/** Within this distance of the list's top or bottom edge, a drag scrolls the list. */
const EDGE = 72;
const EDGE_SPEED = 9;
const SETTLE = { duration: 400, dampingRatio: 0.8 } as const;
const LIFT = { duration: 200, dampingRatio: 1 } as const;
/** Rows make way quickly, so the held card is rarely over a row's text. */
const MAKE_WAY = { duration: 250, dampingRatio: 1 } as const;

/**
 * Rows have fixed heights, so a gap is found from the finger alone. They grow with the text size,
 * whose names stay on one line.
 */
function rowHeights(fontScale: number) {
  const scale = Math.max(fontScale, 1);
  return {
    heading: HEADING_AIR + Math.round(HANDLE_SIZE * scale),
    chat: Math.round(CHAT_HEIGHT * scale),
  };
}

/**
 * Organize's list: every movable row has a ≡ handle. A row lifts as a card under the finger, the
 * others part where it would land, and a held section folds its chats into it. Gaps only open
 * where the drop lands (`dropSlots`), so nothing moves again once it is dropped.
 */
export function OrganizeList({
  items,
  movable,
  layout,
  onDrop,
  renderRow,
  handleLabel,
  moveLabels,
  footer,
}: {
  items: readonly InboxSpaceItem[];
  movable: (item: InboxSpaceItem) => boolean;
  /** The list a drop's result would show, unfolded. */
  layout: (drop: OrganizeResult) => readonly InboxSpaceItem[];
  onDrop: (drop: OrganizeResult) => void;
  renderRow: (item: InboxSpaceItem, carried: number) => ReactNode;
  /** The handle's VoiceOver name, and its actions to move the row one place up or down. */
  handleLabel: (item: InboxSpaceItem) => string;
  moveLabels: { up: string; down: string };
  footer: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const heights = rowHeights(useWindowDimensions().fontScale);
  const heightOf = (item: InboxSpaceItem) =>
    item.type === "heading" ? heights.heading : heights.chat;
  const [folded, setFolded] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const { items: rows, carried } = foldSection(items, folded);

  const active = useSharedValue("");
  const translation = useSharedValue(0);
  const scrolled = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const slot = useSharedValue(-1);
  // Whether a finger is on a handle: auto-scroll stops at release, while the drop settles.
  const held = useSharedValue(false);
  const contentHeight = useSharedValue(0);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const offset = useScrollOffset(scrollRef);

  const tops: number[] = [];
  let total = 0;
  for (const row of rows) {
    tops.push(total);
    total += heightOf(row);
  }
  // While a section is held its chats stay as blank room, so a list scrolled to its end does not
  // shift under the finger.
  const listHeight = total + carried * heights.chat;
  const measured = (): OrganizeGeometry => ({
    keys: rows.map(rowId),
    tops,
    heights: rows.map(heightOf),
    starts: rows.map((row) => (row.type === "heading" ? HEADING_AIR : 0)),
    slots: [],
  });
  const geometry = useSharedValue<OrganizeGeometry>(measured());

  const latest = useRef({ rows, layout, onDrop, measured });
  latest.current = { rows, layout, onDrop, measured };
  const ended = useRef(false);
  // The rows' order and sizes: places change only when it does, not on every render.
  const shape = `${heights.heading}:${heights.chat}:${rows.map(rowId).join()}`;

  useEffect(() => {
    const { rows: current, layout: layoutOf, measured: measure } = latest.current;
    const from = dragging ? current.findIndex((row) => rowId(row) === dragging) : -1;
    const next: OrganizeGeometry = {
      ...measure(),
      slots: from >= 0 ? dropSlots(current, from, layoutOf) : [],
    };
    const reset = ended.current;
    ended.current = false;
    // One UI-thread update: the new places and the end of the drag land on the same frame.
    scheduleOnUI(() => {
      geometry.set(next);
      if (reset) {
        active.set("");
        translation.set(0);
        scrolled.set(0);
        slot.set(-1);
      }
    });
  }, [shape, dragging, geometry, active, translation, scrolled, slot]);

  function begin(key: string, heading: boolean) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDragging(key);
    if (heading) setFolded(key);
    autoScroll.setActive(true);
  }

  function finish(key: string, to: number) {
    autoScroll.setActive(false);
    const { rows: current, onDrop: drop } = latest.current;
    const from = current.findIndex((row) => rowId(row) === key);
    const result =
      from >= 0 && to >= 0 && to !== from
        ? organizeDrop(current, [from], to < from ? to : to + 1)
        : null;
    ended.current = true;
    if (result) drop(result);
    setFolded(null);
    setDragging(null);
  }

  function moveBy(item: InboxSpaceItem, step: 1 | -1) {
    const key = rowId(item);
    const list = foldSection(latest.current.rows, item.type === "heading" ? key : null).items;
    const from = list.findIndex((row) => rowId(row) === key);
    const to = stepSlot(dropSlots(list, from, latest.current.layout), from, step);
    if (to === null) return;
    const result = organizeDrop(list, [from], to < from ? to : to + 1);
    if (result) latest.current.onDrop(result);
  }

  const pickSlot = () => {
    "worklet";
    const g = geometry.get();
    const a = g.keys.indexOf(active.get());
    if (a < 0) return;
    const best = slotAt(g, a, translation.get() + scrolled.get());
    if (best !== slot.get()) slot.set(best);
  };

  // Near an edge the list scrolls under the held row, which stays under the finger.
  const autoScroll = useFrameCallback(() => {
    if (!held.get() || !active.get()) return;
    const frame = measure(scrollRef);
    if (!frame) return;
    const at = fingerY.get() - frame.pageY;
    const speed =
      at < EDGE
        ? -EDGE_SPEED * (1 - Math.max(at, 0) / EDGE)
        : at > frame.height - EDGE
          ? EDGE_SPEED * (1 - Math.max(frame.height - at, 0) / EDGE)
          : 0;
    if (speed === 0) return;
    const max = Math.max(contentHeight.get() - frame.height, 0);
    const next = Math.min(Math.max(offset.get() + speed, 0), max);
    const delta = next - offset.get();
    if (delta === 0) return;
    scrollTo(scrollRef, 0, next, false);
    scrolled.set(scrolled.get() + delta);
    pickSlot();
  }, false);

  useAnimatedReaction(
    () => slot.get(),
    (current, previous) => {
      if (previous !== null && previous >= 0 && current >= 0 && current !== previous) {
        scheduleOnRN(Haptics.selectionAsync);
      }
    },
  );

  const gestureFor = (key: string, heading: boolean) =>
    Gesture.Pan()
      .minDistance(0)
      // The row lifts as soon as the finger is down on its handle, before it moves.
      .onBegin((event) => {
        if (active.get()) return;
        const g = geometry.get();
        held.set(true);
        active.set(key);
        translation.set(0);
        scrolled.set(0);
        fingerY.set(event.absoluteY);
        slot.set(g.keys.indexOf(key));
        scheduleOnRN(begin, key, heading);
      })
      .onUpdate((event) => {
        if (active.get() !== key) return;
        translation.set(event.translationY);
        fingerY.set(event.absoluteY);
        pickSlot();
      })
      .onFinalize(() => {
        if (active.get() !== key) return;
        held.set(false);
        const g = geometry.get();
        const a = g.keys.indexOf(key);
        const to = slot.get();
        translation.set(
          withSpring(landingTop(g, a, to) - (g.tops[a] ?? 0) - scrolled.get(), SETTLE, () => {
            scheduleOnRN(finish, key, to);
          }),
        );
      });

  return (
    <Animated.ScrollView
      ref={scrollRef}
      scrollEnabled={dragging === null}
      // The list runs under the home indicator; its last rows clear it.
      contentContainerStyle={[styles.content, { paddingBottom: 32 + insets.bottom }]}
      onContentSizeChange={(_, height) => contentHeight.set(height)}
    >
      <View style={{ height: listHeight }}>
        {rows.map((item, index) => {
          const key = rowId(item);
          const canMove = movable(item);
          return (
            <OrganizeRow
              key={key}
              rowKey={key}
              top={tops[index]!}
              height={heightOf(item)}
              heading={item.type === "heading"}
              geometry={geometry}
              active={active}
              translation={translation}
              scrolled={scrolled}
              slot={slot}
              handle={
                canMove ? (
                  <GestureDetector gesture={gestureFor(key, item.type === "heading")}>
                    <View
                      accessible
                      accessibilityLabel={handleLabel(item)}
                      accessibilityActions={[
                        { name: "up", label: moveLabels.up },
                        { name: "down", label: moveLabels.down },
                      ]}
                      onAccessibilityAction={(event) =>
                        moveBy(item, event.nativeEvent.actionName === "up" ? -1 : 1)
                      }
                      style={styles.handle}
                    >
                      <NativeSymbol
                        ios="line.3.horizontal"
                        android="reorder-three"
                        size={17}
                        color={native.tertiaryLabel}
                      />
                    </View>
                  </GestureDetector>
                ) : (
                  <View style={styles.handle} />
                )
              }
            >
              {renderRow(item, folded === key ? carried : 0)}
            </OrganizeRow>
          );
        })}
      </View>
      {footer}
    </Animated.ScrollView>
  );
}

function OrganizeRow({
  rowKey,
  top,
  height,
  heading,
  geometry,
  active,
  translation,
  scrolled,
  slot,
  handle,
  children,
}: {
  rowKey: string;
  /** Where the row is laid out, used until its place reaches the UI thread. */
  top: number;
  height: number;
  heading: boolean;
  geometry: { get: () => OrganizeGeometry };
  active: { get: () => string };
  translation: { get: () => number };
  scrolled: { get: () => number };
  slot: { get: () => number };
  handle: ReactNode;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const row = useAnimatedStyle(() => {
    const g = geometry.get();
    const i = g.keys.indexOf(rowKey);
    if (i < 0) return { zIndex: 0, transform: [{ translateY: top }, { scale: 1 }] };
    const a = g.keys.indexOf(active.get());
    if (a === i) {
      return {
        opacity: 1,
        zIndex: 2,
        transform: [
          { translateY: g.tops[i]! + translation.get() + scrolled.get() },
          { scale: withSpring(LIFT_SCALE, LIFT) },
        ],
      };
    }
    const y = restingTop(g, i, a, slot.get());
    return {
      opacity: 1,
      zIndex: 1,
      transform: [{ translateY: withSpring(y, MAKE_WAY) }, { scale: withSpring(1, LIFT) }],
    };
  });
  const card = useAnimatedStyle(() => ({
    opacity: withTiming(active.get() === rowKey ? 1 : 0, { duration: 150 }),
  }));
  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(120)}
      style={[styles.row, { height }, row]}
    >
      <Animated.View
        pointerEvents="none"
        style={[styles.card, heading ? styles.headingCard : null, card]}
      />
      <View style={[styles.rowContent, heading ? styles.headingContent : null]}>
        <View style={styles.rowBody}>{children}</View>
        {handle}
      </View>
    </Animated.View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  const appearance = resolveMobileAppearance();
  const shadows = shadowsForAppearance(appearance);
  return StyleSheet.create({
    content: { paddingTop: 4 },
    row: { position: "absolute", left: 0, right: 0, top: 0 },
    // The lifted row reads as an object: a card under it, rounded and shadowed, inset from the edges.
    card: {
      position: "absolute",
      // 16 pt from each edge once scaled up.
      left: 20,
      right: 20,
      top: 0,
      bottom: 0,
      borderRadius: radii.card,
      backgroundColor: tokens.card,
      // On a near-black page a short shadow does not read: dark uses the card's edge and wide shadow.
      boxShadow: appearance === "dark" ? shadows.card : shadows.floating,
    },
    headingCard: { top: HEADING_AIR },
    rowContent: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: 28,
      paddingRight: 20,
    },
    headingContent: { paddingTop: HEADING_AIR },
    rowBody: { flex: 1, minWidth: 0 },
    handle: {
      width: HANDLE_SIZE,
      height: HANDLE_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
  });
}
