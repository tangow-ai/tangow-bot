import { materials, motion, radii, sizes } from "@tangow/ui-tokens";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { useRouter } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { FullWindowOverlay } from "react-native-screens";
import { useI18n } from "../lib/i18n";
import { useResolvedAppearance } from "../lib/native";
import { openMobileSpace } from "../lib/open-space";
import type { PhoneVoice } from "../lib/phone-voice";
import {
  coveredTitle,
  usePhoneVoice,
  useRootStack,
  useVoiceLine,
  voicePlace,
} from "../lib/phone-voice";
import { botInTabs, coversTabs, openChat, selectedTab } from "../lib/tab-navigation";
import { voiceLineCopy } from "../lib/voice-line";
import { dropVoiceLine, forgetPhoneVoice, voiceFailureOf } from "../lib/voice-live";
import { DETACHED_DROP } from "../lib/voice-pill-shape";
import { GlassBackdrop } from "./glass";
import { NativeSymbol } from "./native-symbol";
import { VoiceLight } from "./voice-light";
import { DROP_SPAN, HANDBACK_MS, VoicePill } from "./voice-pill";

/** How long a screen's own transition has to begin, before the pill moves without it. */
const HANDOVER_MS = 100;
const MOVE = {
  duration: motion.slide,
  easing: Easing.linear,
  reduceMotion: ReduceMotion.Never,
};

const announce = AccessibilityInfo.announceForAccessibility;

/** The voice above the navigation: its light and its pill, on every screen. */
export function VoiceLayer() {
  const voice = usePhoneVoice();
  const [kept, setKept] = useState(voice);
  if (voice && voice !== kept) setKept(voice);
  useEffect(() => {
    if (voice) return;
    const gone = setTimeout(() => setKept(null), HANDBACK_MS);
    return () => clearTimeout(gone);
  }, [voice]);
  useI18n();
  const ended = voiceLineCopy(useVoiceLine())?.sentence;
  useEffect(() => {
    if (ended) announce(ended);
  }, [ended]);
  const shown = voice ?? kept;
  return shown ? <Voice key={shown.bot.id} voice={shown} /> : null;
}

function Voice({ voice: { bot, view, resume, toggleMicrophone, end } }: { voice: PhoneVoice }) {
  const { t } = useI18n();
  const router = useRouter();
  const line = useVoiceLine();
  const gathered = useSharedValue(0);
  const tab = useRootStack((root) => selectedTab(root)?.key);
  const home = useRootStack((root) => !coversTabs(root) && botInTabs(root) === bot.id);

  const tabBefore = useRef<string | null>(null);
  useEffect(() => {
    const before = tabBefore.current;
    tabBefore.current = tab ?? "";
    const to = home ? 0 : 1;
    if (before === null) return voicePlace.set(to);
    const wait = before === tab ? HANDOVER_MS : 0;
    voicePlace.set(withDelay(wait, withTiming(to, MOVE), ReduceMotion.Never));
  }, [home, tab]);

  const phase = view?.phase;
  const phaseBefore = useRef(phase);
  useEffect(() => {
    const before = phaseBefore.current;
    phaseBefore.current = phase;
    if (before === phase) return;
    // A line that says why is announced in its own words.
    if (phase === "on") announce(t("Voice on"));
    else if (phase === "paused" && !line) announce(t("Voice paused"));
    else if (!phase && !voiceFailureOf(line, bot.id)) announce(t("Voice ended"));
  }, [phase]);

  function openBot() {
    void openMobileSpace(bot.spaceId, () =>
      openChat({ pathname: "/thread", params: { botId: bot.id, name: bot.name } }, "navigate"),
    );
  }

  function reconnect() {
    const opens = voiceLineCopy(line)?.fix?.opens;
    // First: back in its conversation, a voice that still has a failure to show ends.
    dropVoiceLine();
    router.push(opens && opens !== "phoneSettings" ? opens : "/providers");
  }

  function offer() {
    switch (voiceFailureOf(line, bot.id)) {
      case undefined:
        return { label: t("Resume"), onPress: resume };
      case "refused":
        return { label: t("Reconnect"), onPress: reconnect };
      case "unavailable":
        return { label: t("Try again"), onPress: resume };
      default:
        return { label: t("See why"), onPress: openBot };
    }
  }

  const paused = offer();
  const pill = (
    <VoicePill
      bot={bot}
      voice={view}
      place={voicePlace}
      gathered={gathered}
      onPressBot={() => {
        if (home) return router.push({ pathname: "/bot", params: { botId: bot.id } });
        openBot();
      }}
      onLongPressBot={home ? () => coveredTitle.openMenu?.() : undefined}
      resumeLabel={paused.label}
      onResume={paused.onPress}
      onToggleMicrophone={toggleMicrophone}
      onEnd={end}
      onClosed={forgetPhoneVoice}
    />
  );
  return (
    <>
      <VoiceLight
        phase={home ? (phase ?? null) : null}
        character={bot.avatarCharacter}
        gathered={gathered}
      />
      {Platform.OS === "ios" ? (
        // Above the sheets too, which iOS draws over the whole app.
        <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
          {pill}
        </FullWindowOverlay>
      ) : (
        pill
      )}
    </>
  );
}

/** The pill's room at the top of a list. It closes as the pill goes out, and the list goes back up. */
export function VoiceRoom({ height = 50 }: { height?: number }) {
  const there = Boolean(usePhoneVoice()?.view);
  const reducedMotion = useReducedMotion();
  return (
    <Animated.View
      style={{
        height: there ? height : 0,
        transitionProperty: "height",
        transitionDuration: there || reducedMotion ? 0 : motion.arrive,
        transitionDelay: there ? 0 : HANDOVER_MS,
        transitionTimingFunction: "ease-in-out",
      }}
    />
  );
}

/**
 * A page pushed over the tabs, whose content starts below the pill. A sheet stays lower than it, and
 * a page that runs under its bar makes the room in its own list: here the bar's inset would absorb it.
 */
export function BelowVoice({
  options,
  children,
}: {
  options: { headerShown?: boolean; headerTransparent?: boolean; presentation?: string };
  children: ReactElement;
}) {
  if (options.headerShown === false || options.presentation === "formSheet") return children;
  return (
    <View style={{ flex: 1 }}>
      <VoiceRoom height={options.headerTransparent ? 0 : DETACHED_DROP} />
      {children}
    </View>
  );
}

/** What stands on the header's row: it leaves the row to the pill while the pill is there. */
export function YieldsToVoice({
  botId,
  style,
  children,
}: {
  /** The bot it names, whose own voice takes its place for as long as it lasts. */
  botId?: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const voice = usePhoneVoice();
  const replaced = voice !== null && voice.bot.id === botId;
  const shown = useAnimatedStyle(() => ({
    opacity: !voice
      ? 1
      : replaced
        ? 0
        : interpolate(voicePlace.get(), [DROP_SPAN, 1], [0, 1], "clamp"),
  }));
  return (
    <Animated.View
      pointerEvents={replaced ? "none" : "box-none"}
      accessibilityElementsHidden={replaced}
      importantForAccessibility={replaced ? "no-hide-descendants" : "auto"}
      style={[style, shown]}
    >
      {children}
    </Animated.View>
  );
}

/** The back button of the voice's conversation: out before the pill, which stays, meets it. */
export function VoiceBackButton({ onPress }: { onPress: () => void }) {
  const { t } = useI18n();
  const appearance = useResolvedAppearance();
  const glass = isLiquidGlassAvailable();
  const shown = useAnimatedStyle(() => ({
    opacity: interpolate(voicePlace.get(), [0, 0.08], [1, 0], "clamp"),
  }));
  return (
    <Animated.View style={shown}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("Back")}
        onPress={onPress}
        style={[styles.back, glass && { boxShadow: materials.control.edge[appearance] }]}
      >
        {glass ? <GlassBackdrop radius={radii.pill} /> : null}
        <NativeSymbol ios="chevron.backward" android="chevron-back" size={19} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  back: {
    width: sizes.composerTarget,
    height: sizes.composerTarget,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
