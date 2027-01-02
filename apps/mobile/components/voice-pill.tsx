import { characterById } from "@tangow/contracts";
import { materials, motion, radii, sizes, voiceLight } from "@tangow/ui-tokens";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { SPRING_TIMING, usePressScaleStyle } from "../lib/chat-motion";
import { commitHaptic, microphoneHaptic } from "../lib/haptics";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { pillFillAt } from "../lib/voice-light";
import { BotAvatar } from "./bot-avatar";
import { GlassBackdrop } from "./glass";
import { NativeSymbol } from "./native-symbol";
import { VoiceBars } from "./voice-bars";

/** What the pill draws of a voice, whatever carries it. */
export type VoiceView = {
  phase: "opening" | "on" | "paused";
  /** Opening again after a pause: the pill stays open. */
  resumed?: boolean;
  microphone: "open" | "muted" | "held";
  thinking: boolean;
  speaking: boolean;
  /** How loud whoever speaks is, from 0 to 1. */
  level: SharedValue<number>;
};

const AVATAR = 34;
const GAP = 12;
const START = 5;
const END = 6;
/** What the title does not have: both ends and the cross. */
const CROSS_ROOM = START + GAP + sizes.quickReply + END;
/** A header button, its margin and the air beside it, on each side of the pill. */
const HEADER_SIDE = 77;
/** The bars, the microphone and the gap between them: the least the pill keeps for what it holds. */
const ROOM = 71;
/** From the header's row to the one below it, where the pill is once its conversation has left. */
const DETACHED_DROP = 68;
/** The share of the page's way out over which the pill goes down. */
const DROP_SPAN = 0.62;
const MAX_FONT_SCALE = 1.2;

/**
 * The voice in the bot's name: one pill above the navigation, always centred. It grows out of the
 * header's title, which hides meanwhile, and closes back into it when the voice ends.
 */
export function VoicePill({
  bot,
  voice,
  place,
  gathered,
  onPressBot,
  onResume,
  onToggleMicrophone,
  onEnd,
  onClosed,
}: {
  bot: { name: string; avatarCharacter?: string | null; status?: string };
  /** Null once the voice has ended: the pill closes, then calls `onClosed`. */
  voice: VoiceView | null;
  /** From 0 in the header to 1 on the row below it, on the finger's own progress. */
  place: SharedValue<number>;
  /** How long the opening light has been on its way into the pill, in ms. */
  gathered: SharedValue<number>;
  onPressBot: () => void;
  onResume: () => void;
  onToggleMicrophone: () => void;
  onEnd: () => void;
  onClosed?: () => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const appearance = useResolvedAppearance();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
  const [kept, setKept] = useState(voice);
  if (voice && voice !== kept) setKept(voice);
  const view = voice ?? kept;

  const opens = Boolean(view && (view.phase !== "opening" || view.resumed));
  const paused = view?.phase === "paused";
  const shown = useSharedValue(opens ? 1 : 0);
  const open = useSharedValue(opens ? 1 : 0);
  const rest = useSharedValue(paused ? 1 : 0);
  const pill = useSharedValue(0);
  const room = useSharedValue(0);

  const present = voice !== null;
  useEffect(() => {
    const go = (to: number, done?: () => void) =>
      withTiming(to, reducedMotion ? { duration: 0 } : SPRING_TIMING, (finished) => {
        "worklet";
        if (finished && done) scheduleOnRN(done);
      });
    shown.set(go(present ? 1 : 0, present ? undefined : onClosed));
    open.set(go(present && opens ? 1 : 0));
  }, [present, opens, reducedMotion]);
  useEffect(() => {
    rest.set(withTiming(paused ? 1 : 0, { duration: motion.arrive }));
  }, [paused, rest]);

  // Laid out once, at its full width: opening and closing only slide its two ends towards the centre.
  const inset = useDerivedValue(
    () => (CROSS_ROOM * (1 - shown.get()) + (room.get() + GAP) * (1 - open.get())) / 2,
  );
  const drop = useAnimatedStyle(() => {
    const way = Math.min(1, Math.max(0, place.get() / DROP_SPAN));
    return {
      opacity: pill.get() ? 1 : 0,
      transform: [{ translateY: DETACHED_DROP * way * way * (3 - 2 * way) }],
    };
  });
  const skin = useAnimatedStyle(() => ({
    left: inset.get(),
    width: Math.max(0, pill.get() - 2 * inset.get()),
    opacity: Math.min(1, shown.get() * 2),
  }));
  const lifted = useAnimatedStyle(() => ({
    opacity: interpolate(place.get(), [0, DROP_SPAN], [0, 1], "clamp"),
  }));
  const filled = useAnimatedStyle(() => ({ opacity: 0.5 * pillFillAt(gathered.get()) }));
  const lead = useAnimatedStyle(() => ({
    transform: [{ translateX: inset.get() - START * (1 - shown.get()) }],
  }));
  const cross = useAnimatedStyle(() => ({
    opacity: interpolate(shown.get(), [0.6, 1], [0, 1], "clamp"),
    transform: [{ translateX: -inset.get() }],
  }));
  const held = useAnimatedStyle(() => ({
    opacity: interpolate(Math.min(shown.get(), open.get()), [0.6, 1], [0, 1], "clamp"),
    transform: [{ translateX: -inset.get() }],
  }));
  const talking = useAnimatedStyle(() => ({
    opacity: interpolate(rest.get(), [0, 0.5], [1, 0], "clamp"),
  }));
  const resting = useAnimatedStyle(() => ({
    opacity: interpolate(rest.get(), [0.5, 1], [0, 1], "clamp"),
  }));

  if (!view) return null;
  const muted = view.microphone !== "open";
  const ink = tokens.foreground;
  const light = voiceLight.tint[characterById(bot.avatarCharacter).shape][appearance];
  return (
    <Animated.View pointerEvents="box-none" style={[styles.row, { top: insets.top }, drop]}>
      <View
        role="group"
        aria-label={t("Voice")}
        pointerEvents={present ? "box-none" : "none"}
        onLayout={(event) => pill.set(event.nativeEvent.layout.width)}
        style={[styles.pill, { maxWidth: screen - 2 * HEADER_SIDE }]}
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.skin, { boxShadow: materials.control.edge[appearance] }, skin]}
        >
          <GlassBackdrop radius={radii.pill} />
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { borderRadius: radii.pill, backgroundColor: materials.menu.fill[appearance] },
              lifted,
            ]}
          />
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: radii.pill,
                backgroundColor: light,
                boxShadow: `0 0 22px 6px ${light}`,
              },
              filled,
            ]}
          />
        </Animated.View>
        <Animated.View style={[styles.lead, lead]}>
          <PressScale label={bot.name} onPress={onPressBot} style={styles.bot}>
            <BotAvatar
              character={bot.avatarCharacter}
              status={bot.status}
              size={AVATAR}
              live={!reducedMotion}
            />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[
                nativeTextStyle("title", { size: 17, weight: 600 }),
                styles.name,
                { color: ink },
              ]}
            >
              {bot.name}
            </Text>
          </PressScale>
        </Animated.View>
        <Animated.View
          pointerEvents={opens ? "box-none" : "none"}
          accessibilityElementsHidden={!opens}
          onLayout={(event) => room.set(event.nativeEvent.layout.width)}
          // Only "Resume" may need more than the bars and the microphone: a long name takes it back.
          style={[styles.room, { flexShrink: paused ? 0 : 9999 }, held]}
        >
          <Animated.View
            pointerEvents={paused ? "auto" : "none"}
            accessibilityElementsHidden={!paused}
            style={resting}
          >
            <PressScale
              label={t("Resume")}
              onPress={onResume}
              style={[styles.resume, { backgroundColor: tokens.primary }]}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                style={[nativeTextStyle("capsule"), { color: tokens.primaryForeground }]}
              >
                {t("Resume")}
              </Text>
            </PressScale>
          </Animated.View>
          <Animated.View
            pointerEvents={paused ? "none" : "box-none"}
            accessibilityElementsHidden={paused}
            style={[styles.talking, talking]}
          >
            <VoiceBars
              ready={view.phase === "on"}
              open={!muted}
              thinking={view.thinking}
              speaking={view.speaking}
              level={view.level}
              character={bot.avatarCharacter}
            />
            <RoundButton
              label={t("Mute microphone")}
              filled={muted}
              disabled={view.microphone === "held"}
              icon={{ ios: "mic", android: "mic-outline" }}
              filledIcon={{ ios: "mic.slash", android: "mic-off-outline" }}
              onPress={() => {
                microphoneHaptic(!muted);
                onToggleMicrophone();
              }}
            />
          </Animated.View>
        </Animated.View>
        <Animated.View style={[styles.cross, cross]}>
          <RoundButton
            label={t("End voice")}
            icon={{ ios: "xmark", android: "close" }}
            onPress={() => {
              commitHaptic();
              onEnd();
            }}
          />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

type Icon = Pick<ComponentProps<typeof NativeSymbol>, "ios" | "android">;

/** 32 pt drawn, 44 for the finger. Grey at rest; `filled` turns the same disc to ink. */
function RoundButton({
  label,
  icon,
  filledIcon,
  filled = false,
  disabled = false,
  onPress,
}: {
  label: string;
  icon: Icon;
  filledIcon?: Icon;
  filled?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const tokens = useMobileTokens();
  const fill = useSharedValue(filled ? 1 : 0);
  useEffect(() => {
    fill.set(withTiming(filled ? 1 : 0, { duration: motion.hover }));
  }, [filled, fill]);
  const on = useAnimatedStyle(() => ({ opacity: fill.get() }));
  const off = useAnimatedStyle(() => ({ opacity: 1 - fill.get() }));
  return (
    <PressScale
      label={label}
      selected={filledIcon ? filled : undefined}
      disabled={disabled}
      onPress={onPress}
      style={[styles.round, { backgroundColor: tokens.secondary, opacity: disabled ? 0.5 : 1 }]}
    >
      <Animated.View style={[styles.icon, off]}>
        <NativeSymbol {...icon} size={16} color={tokens.foreground} />
      </Animated.View>
      {filledIcon ? (
        <Animated.View style={[styles.icon, styles.ink, { backgroundColor: tokens.primary }, on]}>
          <NativeSymbol {...filledIcon} size={16} color={tokens.primaryForeground} />
        </Animated.View>
      ) : null}
    </PressScale>
  );
}

function PressScale({
  label,
  selected,
  disabled = false,
  onPress,
  style,
  children,
}: {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  style: ComponentProps<typeof Animated.View>["style"];
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const { scale, style: pressed } = usePressScaleStyle();
  const press = (to: number) => {
    if (!reducedMotion) scale.set(withTiming(to, { duration: motion.press }));
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      hitSlop={(sizes.composerTarget - sizes.quickReply) / 2}
      onPress={onPress}
      onPressIn={() => press(0.94)}
      onPressOut={() => press(1)}
      style={styles.shrink}
    >
      <Animated.View style={[style, pressed]}>{children}</Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  pill: { height: sizes.composerTarget, flexDirection: "row", alignItems: "center" },
  skin: { position: "absolute", top: 0, bottom: 0, borderRadius: radii.pill },
  shrink: { flexShrink: 1 },
  lead: { flexShrink: 1, marginStart: START },
  bot: { flexDirection: "row", alignItems: "center", gap: 10 },
  name: { flexShrink: 1 },
  room: { marginStart: GAP, minWidth: ROOM, alignItems: "flex-end", justifyContent: "center" },
  resume: {
    height: sizes.quickReply,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    justifyContent: "center",
  },
  talking: { position: "absolute", end: 0, flexDirection: "row", alignItems: "center", gap: GAP },
  cross: { marginStart: GAP, marginEnd: END },
  round: { width: sizes.quickReply, height: sizes.quickReply, borderRadius: radii.pill },
  icon: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  ink: { borderRadius: radii.pill },
});
