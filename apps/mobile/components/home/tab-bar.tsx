import { motion, sizes } from "@tangow/ui-tokens";
import type { Tabs } from "expo-router";
import type { ComponentProps } from "react";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileTokens, resolveMobileAppearance } from "../../lib/appearance";
import { selectionHaptic } from "../../lib/haptics";
import { useI18n } from "../../lib/i18n";
import { native, useMobileTokens, useThemedStyles } from "../../lib/native";
import { shadowsForAppearance } from "../../lib/theme";
import { BottomScrollEdge } from "../ambient-background";
import { BotAvatar } from "../bot-avatar";
import { GlassBackdrop } from "../glass";
import { NativeSymbol } from "../native-symbol";
import { useInbox } from "./inbox-provider";

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

const BAR_HEIGHT = sizes.tabBar;
const BAR_PADDING = sizes.tabBarPadding;
const AVATAR = sizes.tabBarAvatar;
const ICON_SIZE = 26;
const DOT_TOP = -3;
// Leaves an even 2 pt gap on each side of the 2 pt ring, between the avatar and the button's edge.
const RING = AVATAR + 8;
// `motion.ease`, the design system's one curve, as the other mobile animations spell it.
const SLIDE = { duration: motion.arrive, easing: Easing.bezier(0.32, 0.72, 0, 1) };

/** Where the bar's bottom edge sits: just above the home indicator, as the iOS 26 bar does. */
function useTabBarBottom() {
  const { bottom } = useSafeAreaInsets();
  return Math.max(bottom - 13, 12);
}

/** Where the bar's top edge sits, from the screen's bottom. */
export function useTabBarTop() {
  return useTabBarBottom() + BAR_HEIGHT;
}

/** How far a list must pad its end so its last row clears the bar. */
export function useTabBarClearance() {
  return useTabBarTop() + 12;
}

function createTabBarStyles() {
  const tokens = mobileTokens();
  const shadow = shadowsForAppearance(resolveMobileAppearance()).composerRest;
  return StyleSheet.create({
    row: {
      position: "absolute",
      left: sizes.tabBarInset,
      right: sizes.tabBarInset,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    principal: {
      width: BAR_HEIGHT,
      height: BAR_HEIGHT,
      borderRadius: BAR_HEIGHT / 2,
      alignItems: "center",
      justifyContent: "center",
      boxShadow: shadow,
    },
    principalHit: {
      ...StyleSheet.absoluteFill,
      alignItems: "center",
      justifyContent: "center",
    },
    // Concentric with the avatar, halfway between it and the button's edge.
    principalRing: {
      position: "absolute",
      width: RING,
      height: RING,
      borderRadius: RING / 2,
      borderWidth: 2,
      borderColor: tokens.foreground,
    },
    capsule: {
      flex: 1,
      height: BAR_HEIGHT,
      borderRadius: BAR_HEIGHT / 2,
      padding: BAR_PADDING,
      flexDirection: "row",
      boxShadow: shadow,
    },
    pill: {
      position: "absolute",
      left: BAR_PADDING,
      top: BAR_PADDING,
      height: BAR_HEIGHT - 2 * BAR_PADDING,
      borderRadius: (BAR_HEIGHT - 2 * BAR_PADDING) / 2,
      backgroundColor: native.fillPressed,
    },
    tab: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: {
      opacity: 0.7,
    },
    principalDot: {
      top: (BAR_HEIGHT - ICON_SIZE) / 2 + DOT_TOP,
      right: (BAR_HEIGHT - RING) / 2,
    },
    dot: {
      position: "absolute",
      top: DOT_TOP,
      right: -5,
      width: 13,
      height: 13,
      borderRadius: 6.5,
      borderWidth: 2,
      borderColor: tokens.background,
      backgroundColor: tokens.primary,
    },
  });
}

/** The tab bar: the primary bot's button and a glass capsule of icon tabs with a sliding pill. */
export function HomeTabBar({ state, navigation }: TabBarProps) {
  const styles = useThemedStyles(createTabBarStyles);
  const tokens = useMobileTokens();
  const { t } = useI18n();
  const { primaryBot: principal, unread, pending, spaceActionRef } = useInbox();
  const bottom = useTabBarBottom();
  const keyboardVisible = useKeyboardState((keyboard) => keyboard.isVisible);
  const reduced = useReducedMotion();
  const [capsuleWidth, setCapsuleWidth] = useState(0);
  const x = useSharedValue(0);
  const placed = useRef(false);

  const tabs = {
    "(home)": {
      label: unread.home ? `${t("Home")}, ${t("unread")}` : t("Home"),
      dot: unread.home,
      ios: ["house", "house.fill"],
      android: ["home-outline", "home"],
    },
    "(your-turn)": {
      label: pending.length > 0 ? t("Your turn, things are waiting") : t("Your turn"),
      dot: pending.length > 0,
      ios: ["tray", "tray.fill"],
      android: ["file-tray-outline", "file-tray"],
    },
    "(library)": {
      label: t("Library"),
      ios: ["books.vertical", "books.vertical.fill"],
      android: ["library-outline", "library"],
    },
    "(search)": {
      label: t("Search"),
      ios: ["magnifyingglass", "magnifyingglass"],
      android: ["search-outline", "search"],
    },
  } as const;
  const routes = state.routes.filter((route) => route.name in tabs);
  const tabWidth = capsuleWidth > 0 ? (capsuleWidth - 2 * BAR_PADDING) / routes.length : 0;
  const index = routes.findIndex((route) => route.key === state.routes[state.index]?.key);

  useEffect(() => {
    if (!tabWidth) return;
    // On the primary bot's tab no capsule tab is selected: the pill reappears in place, not sliding.
    if (index < 0) {
      placed.current = false;
      return;
    }
    const target = Math.max(index, 0) * tabWidth;
    x.set(placed.current && !reduced ? withTiming(target, SLIDE) : target);
    placed.current = true;
  }, [index, tabWidth, reduced, x]);
  const pillStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  const principalRoute = state.routes.find((route) => route.name === "(primary)");
  const principalSelected = principalRoute?.key === state.routes[state.index]?.key;

  function press(route: (typeof state.routes)[number], selected: boolean) {
    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (!selected && !event.defaultPrevented) {
      selectionHaptic();
      navigation.navigate(route.name, route.params);
    }
  }

  // On iOS the keyboard slides over the bar, which shows through its glass: nothing hides or
  // reappears. Android's keyboard is opaque and resizes the window, which would lift the bar onto it.
  if (keyboardVisible && Platform.OS === "android") return null;

  return (
    <>
      {/* The list fades into the ambient from just above the bar down, as the iOS scroll edge does: rows don't read beside or under it. */}
      {/* Solid from halfway down, so a row passing the gap between the two pills has already faded. */}
      <BottomScrollEdge
        height={bottom + BAR_HEIGHT + 24}
        fade={Math.round((bottom + BAR_HEIGHT + 24) / 2)}
      />
      <View style={[styles.row, { bottom }]} accessibilityElementsHidden={keyboardVisible}>
        {principal && principalRoute ? (
          <View style={styles.principal}>
            <GlassBackdrop radius={BAR_HEIGHT / 2} />
            <Pressable
              accessibilityRole="tab"
              accessibilityLabel={
                unread.primary ? `${principal.name}, ${t("unread")}` : principal.name
              }
              accessibilityState={{ selected: principalSelected }}
              onPress={() => {
                if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
                press(principalRoute, principalSelected);
              }}
              style={({ pressed }) => [styles.principalHit, pressed && styles.pressed]}
            >
              {principalSelected ? <View style={styles.principalRing} /> : null}
              <BotAvatar
                character={principal.avatarCharacter}
                status={principal.status}
                size={AVATAR}
              />
              {unread.primary ? (
                <View accessibilityElementsHidden style={[styles.dot, styles.principalDot]} />
              ) : null}
            </Pressable>
          </View>
        ) : null}
        <View
          accessibilityRole="tablist"
          onLayout={(event) => setCapsuleWidth(event.nativeEvent.layout.width)}
          style={styles.capsule}
        >
          <GlassBackdrop radius={BAR_HEIGHT / 2} />
          {tabWidth > 0 && index >= 0 ? (
            <Animated.View style={[styles.pill, { width: tabWidth }, pillStyle]} />
          ) : null}
          {routes.map((route, position) => {
            const tab = tabs[route.name as keyof typeof tabs];
            const selected = position === index;
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityLabel={tab.label}
                accessibilityState={{ selected }}
                onPress={() => press(route, selected)}
                style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
              >
                <View>
                  <NativeSymbol
                    ios={tab.ios[selected ? 1 : 0]}
                    android={tab.android[selected ? 1 : 0]}
                    size={ICON_SIZE}
                    color={selected ? tokens.foreground : tokens.mutedForeground}
                  />
                  {"dot" in tab && tab.dot ? (
                    <View accessibilityElementsHidden style={styles.dot} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );
}
