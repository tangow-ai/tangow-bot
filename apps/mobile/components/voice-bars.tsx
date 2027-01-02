import { characterById } from "@tangow/contracts";
import { motion, voiceArch, voiceClay } from "@tangow/ui-tokens";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { drawBars, RESTING_BARS } from "../lib/voice-bars";

const TALLEST = 20;

/** Five bars for whoever speaks: in ink for the person, in the bot's clay for the bot. */
export function VoiceBars({
  bar,
  ready,
  open,
  thinking,
  speaking,
  level,
  character,
}: {
  /** How wide a bar is, and the gap after it. */
  bar: number;
  ready: boolean;
  open: boolean;
  thinking: boolean;
  speaking: boolean;
  level: SharedValue<number>;
  character: string | null | undefined;
}) {
  const tokens = useMobileTokens();
  const appearance = useResolvedAppearance();
  const reducedMotion = useReducedMotion();
  const bot = speaking || thinking;
  const silent = !open && !bot;
  const moving = ready && !reducedMotion;
  const drawn = useSharedValue(RESTING_BARS);
  const loop = useFrameCallback(({ timestamp }) => {
    drawn.set(drawBars(drawn.get(), { at: timestamp, level: level.get(), thinking, silent }));
  }, false);
  useEffect(() => {
    loop.setActive(moving);
    if (!moving) drawn.set(RESTING_BARS);
  }, [moving, loop, drawn]);

  const ink = open ? tokens.foreground : tokens.mutedForeground;
  const clay = voiceClay[characterById(character).shape][appearance];
  const tinted = useSharedValue(bot ? 1 : 0);
  useEffect(() => {
    tinted.set(withTiming(bot ? 1 : 0, { duration: motion.arrive }));
  }, [bot, tinted]);
  const tint = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(tinted.get(), [0, 1], [ink, clay]),
  }));

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.bars, { gap: bar, opacity: ready ? 1 : 0 }]}
    >
      {voiceArch.map((still, index) => (
        <Bar
          key={index}
          width={bar}
          index={index}
          drawn={drawn}
          still={reducedMotion && bot ? still : null}
          tint={tint}
        />
      ))}
    </View>
  );
}

/** Two halves, one the mirror of the other, that slide apart: the ends stay round and nothing is laid out again. */
function Bar({
  width,
  index,
  drawn,
  still,
  tint,
}: {
  width: number;
  index: number;
  drawn: SharedValue<typeof RESTING_BARS>;
  still: number | null;
  tint: ReturnType<typeof useAnimatedStyle>;
}) {
  // A number, so that a bar at rest updates no view.
  const height = useDerivedValue(() =>
    Math.max(width, (still ?? drawn.get().heights[index] ?? 0) * TALLEST),
  );
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: (TALLEST - height.get()) / 2 }],
  }));
  return (
    <View>
      <View style={[styles.half, { width }]}>
        <Animated.View style={[styles.bar, { width, borderRadius: width / 2 }, tint, slide]} />
      </View>
      <View style={[styles.half, styles.mirrored, { width }]}>
        <Animated.View style={[styles.bar, { width, borderRadius: width / 2 }, tint, slide]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: "row" },
  half: { height: TALLEST / 2, overflow: "hidden" },
  mirrored: { transform: [{ scaleY: -1 }] },
  bar: { height: TALLEST },
});
