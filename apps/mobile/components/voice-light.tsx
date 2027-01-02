import { characterById } from "@tangow/contracts";
import { motion, voiceLight } from "@tangow/ui-tokens";
import { useEffect, useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { useResolvedAppearance } from "../lib/native";
import { GATHER_MS, lightAt } from "../lib/voice-light";
import type { VoiceView } from "./voice-pill";

const REACH = voiceLight.reachNarrow;
/** How far the light is felt from the edge. */
const DEPTH = REACH * 2.6;
/** A sweep's height, in heights of the screen. */
const SWEEP = 1.52;
/** The island, which only phones with this much above the page have. It is always as far from the page. */
const ISLAND = { from: 59, width: 125, height: 37, above: 48 };
/** The light's falloff, from the edge inwards: one soft bell, so that it never shows a line. */
const FALLOFF = [
  [0, 1],
  [14, 0.88],
  [28, 0.61],
  [40, 0.37],
  [56, 0.14],
  [76, 0.03],
  [100, 0],
] as const;
/** Longer than any voice takes to open. */
const LONG_MS = 10 * 60_000;
const linear = (duration: number) => ({ duration, easing: Easing.linear });
/** A fade, which reduced motion keeps. */
const fade = (duration: number) => ({ ...linear(duration), reduceMotion: ReduceMotion.Never });

/**
 * The light on the screen's edges while a voice opens, in the bot's clay. Once the voice is on it
 * goes up into the pill, which reads `gathered` to fill with it; anything else puts it out.
 */
export function VoiceLight({
  phase,
  character,
  gathered,
}: {
  /** Null without a voice, or away from its conversation. */
  phase: VoiceView["phase"] | null;
  character: string | null | undefined;
  gathered: SharedValue<number>;
}) {
  const appearance = useResolvedAppearance();
  const reducedMotion = useReducedMotion();
  const { height } = useWindowDimensions();
  const { top: corner } = useSafeAreaInsets();
  const [lit, setLit] = useState(false);
  // Kept while it goes out: the voice, and the bot with it, may already be gone.
  const shape = characterById(character).shape;
  const [clay, setClay] = useState(shape);
  const opening = phase === "opening";
  if (opening && !lit) setLit(true);
  if (opening && clay !== shape) setClay(shape);

  const clock = useSharedValue(0);
  const shown = useSharedValue(reducedMotion ? 0 : 1);
  useEffect(() => {
    if (!lit) return;
    if (opening) {
      gathered.set(0);
      clock.set(0);
      clock.set(withTiming(LONG_MS, linear(LONG_MS)));
      shown.set(reducedMotion ? 0 : 1);
      if (reducedMotion) shown.set(withTiming(1, fade(motion.arrive)));
      return;
    }
    const out = (finished?: boolean) => {
      "worklet";
      if (finished) scheduleOnRN(setLit, false);
    };
    cancelAnimation(clock);
    if (phase === "on" && !reducedMotion) {
      gathered.set(withTiming(GATHER_MS, linear(GATHER_MS), out));
    } else if (gathered.get() < motion.gather) {
      // Stopped on its way into the pill, the light no longer fills it.
      cancelAnimation(gathered);
      shown.set(
        withTiming(0, fade(motion.stepOut), (finished) => {
          "worklet";
          if (finished) gathered.set(0);
          out(finished);
        }),
      );
    }
  }, [lit, opening, phase, reducedMotion]);

  const light = useDerivedValue(() => lightAt(clock.get(), gathered.get()));
  const all = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const frame = useAnimatedStyle(() => ({
    opacity: reducedMotion ? voiceLight.still : light.get().frame,
  }));
  const top = useAnimatedStyle(() => ({ opacity: light.get().top }));
  const bottom = useAnimatedStyle(() => ({ opacity: light.get().bottom }));
  const halo = useAnimatedStyle(() => ({
    opacity: reducedMotion ? 0.6 * voiceLight.still : light.get().halo,
  }));
  const crown = useAnimatedStyle(() => ({
    opacity: light.get().crown,
    transform: [{ scaleX: 0.62 * light.get().crownWidth }],
  }));

  if (!lit) return null;
  const tint = voiceLight.tint[clay][appearance];
  const stops = FALLOFF.map(([at, share]) => `${withShare(tint, share)} ${at}%`).join(", ");
  const sides = ["0%", "100%"].map((x) => `radial-gradient(${DEPTH}px 50% at ${x} 50%, ${stops})`);
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        StyleSheet.absoluteFill,
        { overflow: "hidden", mixBlendMode: voiceLight.blend[appearance] },
        all,
      ]}
    >
      <Glow
        place={StyleSheet.absoluteFill}
        paint={{
          // The status bar's height is close to the radius of the screen's own corners; the outer
          // shadow lights what a tighter screen shows beyond it.
          borderRadius: corner > 40 ? corner : 0,
          boxShadow: `inset 0 0 ${REACH * 1.52}px ${REACH * 0.62}px ${tint}, 0 0 0 ${corner}px ${tint}`,
        }}
        lit={frame}
      />
      {Platform.OS === "ios" && corner >= ISLAND.from ? (
        <Glow
          place={[styles.island, { top: corner - ISLAND.above }]}
          paint={{
            borderRadius: ISLAND.height / 2,
            backgroundColor: tint,
            boxShadow: `0 0 20px 8px ${tint}`,
          }}
          lit={halo}
        />
      ) : null}
      {reducedMotion ? null : (
        <>
          {[0, 1].map((turn) => (
            <Sweep key={turn} turn={turn} light={light} height={height} image={sides.join(", ")} />
          ))}
          <Glow
            place={[styles.edge, { top: 0 }]}
            paint={{ experimental_backgroundImage: `linear-gradient(to bottom, ${stops})` }}
            lit={top}
          />
          <Glow
            place={[styles.edge, { bottom: 0 }]}
            paint={{ experimental_backgroundImage: `linear-gradient(to top, ${stops})` }}
            lit={bottom}
          />
          <Glow
            place={[styles.edge, { top: 0, height: corner + DEPTH - 10 }]}
            paint={{
              experimental_backgroundImage: `radial-gradient(50% 100% at 50% 0%, ${stops})`,
            }}
            lit={crown}
          />
        </>
      )}
    </Animated.View>
  );
}

/** One light on both sides at once. */
function Sweep({
  turn,
  light,
  height,
  image,
}: {
  turn: number;
  light: SharedValue<ReturnType<typeof lightAt>>;
  height: number;
  image: string;
}) {
  const style = useAnimatedStyle(() => {
    const { strength, centre } = light.get().sweeps[turn]!;
    return {
      opacity: strength,
      transform: [{ translateY: (centre - SWEEP / 2) * height }],
    };
  });
  return (
    <Glow
      place={[styles.sweep, { height: SWEEP * height }]}
      paint={{ experimental_backgroundImage: image }}
      lit={style}
    />
  );
}

/**
 * What is painted is a view of its own, inside the one that moves: React Native rebuilds a view's
 * gradients and shadows each time its opacity changes.
 */
function Glow({
  place,
  paint,
  lit,
}: {
  place: StyleProp<ViewStyle>;
  paint: ViewStyle;
  lit: ReturnType<typeof useAnimatedStyle>;
}) {
  return (
    <Animated.View style={[place, lit]}>
      <View style={[StyleSheet.absoluteFill, paint]} />
    </Animated.View>
  );
}

/** An `rgba()` tint at a share of its own opacity. */
function withShare(tint: string, share: number) {
  return tint.replace(/[\d.]+\)$/, (alpha) => `${(Number.parseFloat(alpha) * share).toFixed(3)})`);
}

const styles = StyleSheet.create({
  edge: { position: "absolute", left: 0, right: 0, height: DEPTH },
  sweep: { position: "absolute", left: 0, right: 0, top: 0 },
  island: {
    position: "absolute",
    alignSelf: "center",
    width: ISLAND.width,
    height: ISLAND.height,
  },
});
