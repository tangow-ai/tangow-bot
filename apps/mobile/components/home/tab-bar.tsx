import { ambientFloor } from "@tangow/ui-tokens";
import type { Tabs } from "expo-router";
import { useRouter } from "expo-router";
import type { ComponentProps } from "react";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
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
import { native, useMobileTokens, useResolvedAppearance, useThemedStyles } from "../../lib/native";
import { openMobileSpace } from "../../lib/open-space";
import { hexWithAlpha } from "../../lib/stop-contour-math";
import { shadowsForAppearance } from "../../lib/theme";
import { BotAvatar } from "../bot-avatar";
import { GlassBackdrop } from "../glass";
import { NativeSymbol } from "../native-symbol";
import { useInbox } from "./inbox-provider";

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

const BAR_HEIGHT = 54;
const BAR_PADDING = 4;
// The design system's one curve, `ease-quiet`.
const SLIDE = { duration: 250, easing: Easing.bezier(0.32, 0.72, 0, 1) };

/** Where the bar's bottom edge sits: just above the home indicator, as the iOS 26 bar does. */
function useTabBarBottom() {
  const { bottom } = useSafeAreaInsets();
  return Math.max(bottom - 13, 12);
}

/** How far a list must pad its end so its last row clears the bar. */
export function useTabBarClearance() {
  return useTabBarBottom() + BAR_HEIGHT + 12;
}

function createTabBarStyles() {
  const tokens = mobileTokens();
  const shadow = shadowsForAppearance(resolveMobileAppearance()).composerRest;
  return StyleSheet.create({
    fade: { position: "absolute", left: 0, right: 0, bottom: 0 },
    row: {
      position: "absolute",
      left: 14,
      right: 14,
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
    dot: {
      position: "absolute",
      top: -3,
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
  const router = useRouter();
  const { me, spaces, pending, spaceActionRef } = useInbox();
  const bottom = useTabBarBottom();
  const appearance = useResolvedAppearance();
  const keyboardVisible = useKeyboardState((keyboard) => keyboard.isVisible);
  const reduced = useReducedMotion();
  const [capsuleWidth, setCapsuleWidth] = useState(0);
  const x = useSharedValue(0);
  const placed = useRef(false);

  const tabs = {
    index: {
      label: t("Home"),
      ios: ["house", "house.fill"],
      android: ["home-outline", "home"],
    },
    "a-toi": {
      label: pending.length > 0 ? t("Your turn, things are waiting") : t("Your turn"),
      ios: ["tray", "tray.fill"],
      android: ["file-tray-outline", "file-tray"],
    },
    search: {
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
    const target = Math.max(index, 0) * tabWidth;
    x.set(placed.current && !reduced ? withTiming(target, SLIDE) : target);
    placed.current = true;
  }, [index, tabWidth, reduced, x]);
  const pillStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  const principal = me?.primaryBotId
    ? spaces.flatMap((space) => space.bots).find((bot) => bot.id === me.primaryBotId)
    : undefined;

  if (keyboardVisible) return null;

  return (
    <>
      {/* The list fades into the ambient from just above the bar down, as the iOS scroll edge does: rows don't read beside or under it. */}
      <View
        pointerEvents="none"
        style={[
          styles.fade,
          {
            height: bottom + BAR_HEIGHT + 24,
            experimental_backgroundImage: `linear-gradient(to bottom, ${hexWithAlpha(ambientFloor[appearance], 0)} 0%, ${hexWithAlpha(ambientFloor[appearance], 0.95)} 70%)`,
          },
        ]}
      />
      <View style={[styles.row, { bottom }]}>
        {principal ? (
          <View style={styles.principal}>
            <GlassBackdrop radius={BAR_HEIGHT / 2} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={principal.name}
              onPress={() => {
                if (spaceActionRef.current.busy || spaceActionRef.current.recoveryId) return;
                void openMobileSpace(principal.spaceId, () =>
                  router.push({
                    pathname: "/thread",
                    params: { botId: principal.id, name: principal.name },
                  }),
                );
              }}
              style={({ pressed }) => [styles.principalHit, pressed && styles.pressed]}
            >
              <BotAvatar
                character={principal.avatarCharacter}
                status={principal.status}
                size={42}
              />
            </Pressable>
          </View>
        ) : null}
        <View
          accessibilityRole="tablist"
          onLayout={(event) => setCapsuleWidth(event.nativeEvent.layout.width)}
          style={styles.capsule}
        >
          <GlassBackdrop radius={BAR_HEIGHT / 2} />
          {tabWidth > 0 ? (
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
                onPress={() => {
                  const event = navigation.emit({
                    type: "tabPress",
                    target: route.key,
                    canPreventDefault: true,
                  });
                  if (!selected && !event.defaultPrevented) {
                    selectionHaptic();
                    navigation.navigate(route.name, route.params);
                  }
                }}
                style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
              >
                <View>
                  <NativeSymbol
                    ios={tab.ios[selected ? 1 : 0]}
                    android={tab.android[selected ? 1 : 0]}
                    size={26}
                    color={selected ? tokens.foreground : tokens.mutedForeground}
                  />
                  {route.name === "a-toi" && pending.length > 0 ? (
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
