import MaskedView from "@react-native-masked-view/masked-view";
import { characterById } from "@tangow/contracts";
import { materials, motion, radii, sizes, voiceLight } from "@tangow/ui-tokens";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  AVATAR,
  DETACHED_DROP,
  END,
  GAP,
  HEADER_NAME,
  HEADER_SIDE,
  mix,
  NAME_FADE,
  NAME_FONT_SCALE,
  NAME_GAP,
  pillAt,
  pillStops,
  START,
} from "../lib/voice-pill-shape";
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

/** From the pill's end to the controls that the cross comes after. */
const CROSS_ROOM = GAP + sizes.quickReply + END;
/** Longer than any name gets. */
const MASK = 320;
/** How long the closed pill stays over the title it gives its place to, which the header draws late. */
export const HANDBACK_MS = 80;
/** The share of the page's way out over which the pill goes down. */
export const DROP_SPAN = 0.62;

/**
 * The voice in the bot's name: one pill above the navigation, always centred. It grows out of the
 * header's title, which hides meanwhile, and closes back into it when the voice ends.
 */
export function VoicePill({
  bot,
  voice,
  place,
  gathered,
  resumeLabel,
  onPressBot,
  onLongPressBot,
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
  /** What a paused voice offers: to go on, or what repairs it. */
  resumeLabel: string;
  onPressBot: () => void;
  onLongPressBot?: () => void;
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
  const { width: screen, fontScale } = useWindowDimensions();
  const widest = screen - 2 * HEADER_SIDE;
  const [kept, setKept] = useState(voice);
  if (voice && voice !== kept) setKept(voice);
  const view = voice ?? kept;

  const opens = Boolean(view && (view.phase !== "opening" || view.resumed));
  const paused = view?.phase === "paused";
  const shown = useSharedValue(opens ? 1 : 0);
  const open = useSharedValue(opens ? 1 : 0);
  const rest = useSharedValue(paused ? 1 : 0);
  const [nameWidth, setName] = useState<number>();
  const [resumeWidth, setResume] = useState<number>();
  const name = nameWidth ?? 0;
  const resume = (resumeWidth ?? 0) + 2 * GAP;
  const stops = useMemo(
    () => pillStops(name, resume, widest, Math.min(fontScale, NAME_FONT_SCALE)),
    [name, resume, widest, fontScale],
  );

  const present = voice !== null;
  const closed = useRef(onClosed);
  closed.current = onClosed;
  useEffect(() => {
    if (!view) return;
    const close = () => {
      closed.current?.();
      setTimeout(() => setKept(null), HANDBACK_MS);
    };
    const go = (to: number, done?: () => void) =>
      withTiming(to, reducedMotion ? { duration: 0 } : SPRING_TIMING, (finished) => {
        "worklet";
        if (finished && done) scheduleOnRN(done);
      });
    shown.set(go(present ? 1 : 0, present ? undefined : close));
    open.set(go(present && opens ? 1 : 0));
  }, [present, opens, reducedMotion, !view]);
  useEffect(() => {
    rest.set(withTiming(paused ? 1 : 0, { duration: motion.arrive }));
  }, [paused, rest]);

  // Both ends slide and the controls grow with their room. Only the skin is laid out as it moves.
  const shape = useDerivedValue(() => pillAt(stops, shown.get(), open.get(), rest.get()));
  const inset = useDerivedValue(() => (widest - shape.get().width) / 2);
  const drop = useAnimatedStyle(() => {
    const way = Math.min(1, Math.max(0, place.get() / DROP_SPAN));
    // Away from the header there is no title to close into: it goes out whole.
    const there = mix(1, shown.get(), way);
    return reducedMotion
      ? {
          opacity: there * Math.abs(2 * way - 1),
          transform: [{ translateY: DETACHED_DROP * Math.round(way) }],
        }
      : {
          opacity: there,
          transform: [{ translateY: DETACHED_DROP * way * way * (3 - 2 * way) }],
        };
  });
  const skin = useAnimatedStyle(() => ({
    left: inset.get(),
    width: shape.get().width,
    opacity: Math.min(1, shown.get() * 2),
  }));
  const lifted = useAnimatedStyle(() => ({
    opacity: interpolate(place.get(), [0, DROP_SPAN], [0, 1], "clamp"),
  }));
  const filled = useAnimatedStyle(() => ({ opacity: 0.5 * pillFillAt(gathered.get()) }));
  const lead = useAnimatedStyle(() => ({
    transform: [{ translateX: inset.get() + START * shape.get().ends }],
  }));
  const cut = useAnimatedStyle(() => {
    const seen = shape.get().name / shape.get().scale;
    // The fade is there as soon as a few points are cut, so that no letter reaches the bars.
    const whole = 1 - Math.min(1, Math.max(0, name - seen) / 4);
    return { transform: [{ translateX: seen + NAME_FADE * whole - MASK }] };
  });
  const sized = useAnimatedStyle(() => ({ transform: [{ scale: shape.get().scale }] }));
  // As the pill closes, its controls are gone before half of the way.
  const clear = (seen: number) => {
    "worklet";
    return present ? seen : Math.max(0, 2 * seen - 1);
  };
  const cross = useAnimatedStyle(() => {
    const { ends } = shape.get();
    return {
      opacity: clear(ends),
      transform: [{ translateX: END * (1 - ends) - inset.get() }, { scale: ends }],
    };
  });
  const held = useAnimatedStyle(() => ({
    opacity: clear(open.get()),
    transform: [
      { translateX: CROSS_ROOM * (1 - shape.get().ends) - inset.get() },
      { scale: open.get() },
    ],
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
  const stop = stops[!present ? "title" : paused ? "paused" : opens ? "talk" : "cross"];
  return (
    <Animated.View pointerEvents="box-none" style={[styles.row, { top: insets.top }, drop]}>
      <View
        role="group"
        aria-label={t("Voice")}
        pointerEvents={present ? "box-none" : "none"}
        style={[
          styles.pill,
          { width: widest, opacity: nameWidth === undefined || resumeWidth === undefined ? 0 : 1 },
        ]}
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
          <Animated.View style={[StyleSheet.absoluteFill, filled]}>
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  borderRadius: radii.pill,
                  backgroundColor: light,
                  boxShadow: `0 0 22px 6px ${light}`,
                },
              ]}
            />
          </Animated.View>
        </Animated.View>
        <Animated.View style={[styles.lead, lead]}>
          <PressScale
            label={bot.name}
            onPress={onPressBot}
            onLongPress={onLongPressBot}
            style={[styles.bot, { width: AVATAR + NAME_GAP + stop.name }]}
          >
            <BotAvatar
              character={bot.avatarCharacter}
              status={bot.status}
              size={AVATAR}
              live={!reducedMotion}
            />
            <Animated.View style={[styles.sized, sized]}>
              <MaskedView
                style={styles.name}
                maskElement={<Animated.View style={[styles.mask, cut]} />}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={NAME_FONT_SCALE}
                  onLayout={(event) => setName(event.nativeEvent.layout.width)}
                  style={[HEADER_NAME, { color: ink }]}
                >
                  {bot.name}
                </Text>
              </MaskedView>
            </Animated.View>
          </PressScale>
        </Animated.View>
        <Animated.View
          pointerEvents={opens ? "box-none" : "none"}
          {...hiddenFromReaders(!opens || !present)}
          style={[styles.room, held]}
        >
          <Animated.View
            pointerEvents={paused ? "auto" : "none"}
            {...hiddenFromReaders(!paused)}
            style={resting}
          >
            <PressScale
              label={resumeLabel}
              onPress={onResume}
              style={[styles.resume, { width: stops.resume, backgroundColor: tokens.primary }]}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={NAME_FONT_SCALE}
                style={[nativeTextStyle("capsule"), { color: tokens.primaryForeground }]}
              >
                {resumeLabel}
              </Text>
            </PressScale>
          </Animated.View>
          <Animated.View
            pointerEvents={paused ? "none" : "box-none"}
            {...hiddenFromReaders(paused)}
            style={[styles.talking, talking]}
          >
            <VoiceBars
              bar={stops.bar}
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
        {/* Measured apart: the button takes its width from this one. */}
        <View {...hiddenFromReaders(true)} pointerEvents="none" style={styles.measure}>
          <Text
            maxFontSizeMultiplier={NAME_FONT_SCALE}
            onLayout={(event) => setResume(event.nativeEvent.layout.width)}
            style={nativeTextStyle("capsule")}
          >
            {resumeLabel}
          </Text>
        </View>
        <Animated.View {...hiddenFromReaders(!present)} style={[styles.cross, cross]}>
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

function hiddenFromReaders(hidden: boolean) {
  return {
    accessibilityElementsHidden: hidden,
    importantForAccessibility: hidden ? ("no-hide-descendants" as const) : ("auto" as const),
  };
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
      style={[styles.round, { backgroundColor: tokens.secondary }]}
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
  onLongPress,
  style,
  children,
}: {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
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
      onLongPress={onLongPress}
      onPressIn={() => press(0.94)}
      onPressOut={() => press(1)}
    >
      <Animated.View style={[style, pressed]}>{children}</Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  pill: { height: sizes.composerTarget, justifyContent: "center" },
  skin: { position: "absolute", top: 0, bottom: 0, borderRadius: radii.pill },
  lead: { position: "absolute", left: 0 },
  bot: { flexDirection: "row", alignItems: "center", gap: NAME_GAP },
  sized: { transformOrigin: "left" },
  name: { width: MASK, flexDirection: "row" },
  measure: { position: "absolute", width: MASK, flexDirection: "row", opacity: 0 },
  mask: {
    width: MASK,
    height: "100%",
    experimental_backgroundImage: `linear-gradient(to right, #000 ${100 * (1 - NAME_FADE / MASK)}%, transparent)`,
  },
  room: {
    position: "absolute",
    right: CROSS_ROOM,
    alignItems: "flex-end",
    justifyContent: "center",
    transformOrigin: "right",
  },
  resume: {
    height: sizes.quickReply,
    borderRadius: radii.pill,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  talking: { position: "absolute", right: 0, flexDirection: "row", alignItems: "center", gap: GAP },
  cross: { position: "absolute", right: END, transformOrigin: "right" },
  round: { width: sizes.quickReply, height: sizes.quickReply, borderRadius: radii.pill },
  icon: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  ink: { borderRadius: radii.pill },
});
