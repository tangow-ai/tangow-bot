import { backgroundTaskCount } from "@tangow/core";
import { motion } from "@tangow/ui-tokens";
import { useEffect, useMemo, useRef, useState } from "react";
import { Easing, Animated as NativeAnimated, StyleSheet } from "react-native";
import Animated, {
  FadeInDown,
  FadeOutUp,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useChatReducedMotion } from "../lib/chat-motion";
import { useMobileTokens } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";

// Enough butting segments that the stepped opacity reads as one smooth tail.
const ARC_SEGMENTS = 96;

/**
 * An ink arc turning once per `motion.flow`: the ring's edge in the header and the spinner of a
 * task's line. Its tail starts at `tail` of a turn and brightens to ink at its head, like the web
 * ring's conic sweep. Rotates the whole `Svg` on the native driver, so a turn costs no React render
 * and no commit. Reduced motion: the arc holds still.
 */
export function TaskArc({
  size,
  stroke,
  color,
  tail = 0.55,
}: {
  size: number;
  stroke: number;
  color: string;
  tail?: number;
}) {
  const reducedMotion = useChatReducedMotion();
  const opacities = useMemo(
    () =>
      Array.from({ length: ARC_SEGMENTS }, (_, index) =>
        Math.max(0, (index / ARC_SEGMENTS - tail) / (1 - tail)),
      ),
    [tail],
  );
  const turn = useRef(new NativeAnimated.Value(0)).current;
  useEffect(() => {
    turn.setValue(0);
    if (reducedMotion) return;
    const spin = NativeAnimated.loop(
      NativeAnimated.timing(turn, {
        toValue: 1,
        duration: motion.flow,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    spin.start();
    return () => spin.stop();
  }, [reducedMotion, turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const radius = size / 2 - stroke / 2;
  const circumference = 2 * Math.PI * radius;
  const segment = circumference / ARC_SEGMENTS;
  return (
    <NativeAnimated.View
      pointerEvents="none"
      style={{ position: "absolute", width: size, height: size, transform: [{ rotate }] }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {opacities.map((opacity, index) =>
          opacity > 0 ? (
            <Circle
              key={index}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={color}
              strokeOpacity={opacity}
              strokeWidth={stroke}
              strokeDasharray={`${segment} ${circumference - segment}`}
              strokeDashoffset={-index * segment}
            />
          ) : null,
        )}
      </Svg>
    </NativeAnimated.View>
  );
}

const RING_SIZE = 34;
// Room around the disc for its pulse, which the slot would otherwise clip.
const PULSE_ROOM = 3;
// The slot carries the gap from the name, so a closed ring leaves no space behind.
const RING_SLOT = 10 + RING_SIZE + PULSE_ROOM;
// The opening spring of the validated animation: damping 0.5, response 0.5 s.
const OPEN_SPRING = {
  mass: 1,
  stiffness: ((2 * Math.PI) / 0.5) ** 2,
  damping: 2 * 0.5 * ((2 * Math.PI) / 0.5),
};

/**
 * The thread title's sign that the bot's background tasks run: an avatar-sized disc right of the
 * name, an ink arc turning around it and the task count at its centre ("9+" past nine). Ink, never
 * the bot's colour: the colour is identity, this is a state. Decorative: the title names the tasks.
 *
 * It opens with a spring that widens the title, its digit rolls when the count changes, and it
 * closes without a bounce. Mounted with tasks (the thread opens while they run), it stands open
 * from the first frame, digit included. Reduced motion: no spring, no roll, a still arc.
 */
export function BackgroundTaskRing({ count }: { count: number }) {
  const tokens = useMobileTokens();
  const reducedMotion = useChatReducedMotion();
  const open = count > 0;
  // While it closes the ring keeps showing the last count rather than a 0.
  const [shown, setShown] = useState(count);
  if (open && shown !== count) setShown(count);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const slot = useSharedValue(open ? RING_SLOT : 0);
  const pulse = useSharedValue(1);
  // False until the first count has drawn: the digit only rolls for a change.
  const settled = useRef(false);

  useEffect(() => {
    if (open) {
      slot.value = reducedMotion ? RING_SLOT : withSpring(RING_SLOT, OPEN_SPRING);
      return;
    }
    if (reducedMotion) {
      slot.value = 0;
      setMounted(false);
      return;
    }
    slot.value = withTiming(0, { duration: motion.morph });
    const timer = setTimeout(() => setMounted(false), motion.morph);
    return () => clearTimeout(timer);
  }, [open, reducedMotion]);

  useEffect(() => {
    if (!settled.current) {
      settled.current = true;
      return;
    }
    if (!open || reducedMotion) return;
    pulse.value = withSequence(
      withTiming(1.08, { duration: motion.press / 2 }),
      withTiming(1, { duration: motion.press }),
    );
  }, [shown]);

  const slotStyle = useAnimatedStyle(() => ({
    width: slot.value,
    opacity: Math.min(1, slot.value / RING_SLOT),
  }));
  const discStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value * Math.min(1, Math.max(0.6, slot.value / RING_SLOT)) }],
  }));
  if (!mounted) return null;
  const label = backgroundTaskCount(shown);
  const roll = settled.current && !reducedMotion;
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.slot, slotStyle]}
    >
      <Animated.View style={[styles.disc, { backgroundColor: tokens.avatarDisc }, discStyle]}>
        <TaskArc size={RING_SIZE} stroke={2} color={tokens.foreground} />
        <Animated.Text
          key={label}
          entering={roll ? FadeInDown.duration(motion.label) : undefined}
          exiting={roll ? FadeOutUp.duration(motion.label) : undefined}
          style={[styles.count, { color: tokens.foreground }]}
        >
          {label}
        </Animated.Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  slot: {
    height: RING_SIZE + PULSE_ROOM * 2,
    paddingRight: PULSE_ROOM,
    overflow: "hidden",
    alignItems: "flex-end",
    justifyContent: "center",
  },
  disc: {
    width: RING_SIZE,
    height: RING_SIZE,
    borderRadius: RING_SIZE / 2,
    // The rolling digit leaves and enters through the disc's edge.
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  count: {
    position: "absolute",
    fontVariant: ["tabular-nums"],
    ...nativeTextStyle("meta", { weight: 600 }),
  },
});
