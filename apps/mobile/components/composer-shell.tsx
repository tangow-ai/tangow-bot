import { motion, radii, sizes } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { useEffect } from "react";
import type { ViewProps } from "react-native";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { mobileTokens, resolveMobileAppearance } from "../lib/appearance";
import { selectionHaptic } from "../lib/haptics";
import { t } from "../lib/i18n";
import { useMobileTokens, useThemedStyles } from "../lib/native";
import type { MenuAction } from "../lib/native-menu";
import { shadowsForAppearance } from "../lib/theme";
import type { VolumeStore } from "../lib/volume-store";
import { useVolume } from "../lib/volume-store";
import { GlassBackdrop } from "./glass";
import { NativeMenu } from "./native-menu";
import { NativeSymbol } from "./native-symbol";

export type ComposerState = "idle" | "typing" | "dictating" | "speaking";

/**
 * Press feedback for a composer icon: it settles to scale .9 and, for a bare icon, a round
 * `pressed` fill fades in behind it, concentric with the 36 pt action disc. Timing rather than a
 * spring: a press is a two-state change, and a timing retargets from wherever it is, so a quick
 * tap-and-release reverses mid-way. Under reduced motion the fill switches without fading and the
 * icon keeps its size.
 */
export function useComposerPress() {
  const reducedMotion = useReducedMotion();
  const pressed = useSharedValue(0);
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: reducedMotion ? 1 : 1 - pressed.value * 0.1 }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ opacity: pressed.value }));
  const press = (down: boolean) => {
    const target = down ? 1 : 0;
    if (reducedMotion) {
      pressed.value = target;
      return;
    }
    // Down at once under the thumb, eased back on release.
    pressed.value = withTiming(target, {
      duration: down ? motion.fill : motion.press,
      easing: Easing.bezier(0.32, 0.72, 0, 1),
    });
  };
  return { iconStyle, fillStyle, press };
}

/** The round `pressed` fill behind a bare composer icon; see `useComposerPress`. */
export function ComposerPressFill({ style }: { style: ReturnType<typeof useAnimatedStyle> }) {
  const tokens = useMobileTokens();
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          width: sizes.composerAction,
          height: sizes.composerAction,
          borderRadius: radii.pill,
          backgroundColor: tokens.pressed,
        },
        style,
      ]}
    />
  );
}

const BAR_DELAYS_MS = [0, 140, 280, 420];
const DICTATION_OUTLINE = 1.5;

export interface ComposerShellProps extends Omit<ViewProps, "children"> {
  /** A mention chip, or the avatar of the bot that is speaking. */
  leading?: ReactNode;
  /** Pending attachments — a row above the field, inside the capsule . */
  attachments?: ReactNode;
  /** The field itself. */
  children: ReactNode;
  /** Round-icon buttons: mic, send, stop. */
  trailing?: ReactNode;
  state?: ComposerState;
  /** The field has focus: a hairline ring, the web's `focus-within` ring. */
  focused?: boolean;
  /** Dictation mode: a 1.5 pt ink outline replaces the usual
   * focus ring, so the capsule reads as "listening" rather than "focused". */
  dictating?: boolean;
  /**
   * Dictation mode's own row, under the field: × on the left, the waveform
   * in the middle (this component's own four bars), then this content on
   * the right (the ✓ disc, plus Stop when a reply is running). Only drawn
   * while `dictating` is true, mirroring `@tangow/ui-web`'s
   * `dictationCancel`/`dictationConfirm`.
   */
  dictationCancel?: ReactNode;
  dictationConfirm?: ReactNode;
  /** The engine's current input level (`-2`..`10`, at or below 0 is
   * silent), when it reports one via `volumechange`; `null` (the default)
   * falls back to a looping pulse instead of following the audio level. */
  dictationVolume?: VolumeStore;
}

/**
 * The capsule at the bottom of the thread, on the `control` glass.
 * Mirrors `packages/ui-web/src/composer-shell.tsx`; the thread puts `ComposerAttachButton` in
 * `leading`.
 */
export function ComposerShell({
  leading,
  attachments,
  children,
  trailing,
  state = "idle",
  focused = false,
  dictating = false,
  dictationCancel,
  dictationConfirm,
  dictationVolume,
  style,
  ...props
}: ComposerShellProps) {
  const styles = useThemedStyles(createComposerShellStyles);
  return (
    <View
      style={[
        styles.root,
        dictating ? styles.dictating : focused ? styles.focused : undefined,
        style,
      ]}
      {...props}
    >
      {/* Inside dictation's outline, the glass follows the border's inner curve. */}
      <GlassBackdrop radius={dictating ? radii.composer - DICTATION_OUTLINE : radii.composer} />
      {attachments ? <View style={styles.attachmentsRow}>{attachments}</View> : null}
      <View style={[styles.fieldRow, leading ? styles.withLeading : styles.withoutLeading]}>
        {leading}
        <View style={styles.field}>{children}</View>
        {trailing}
      </View>
      {dictating && (dictationCancel || dictationConfirm) ? (
        <View style={styles.dictationRow}>
          {dictationCancel}
          <ComposerDictationWaveform volume={dictationVolume} />
          {dictationConfirm}
        </View>
      ) : null}
    </View>
  );
}

/** The waveform in dictation's bottom row: 4 bars, ink, grouped in the
 * middle of the space between × and ✓ (as on web). Follows the engine's own volume level when the module
 * reports one (`volume` in [-2, 10], anything at or below 0 read as silent);
 * otherwise falls back to the looping pulse — frozen either way under
 * reduced motion. */
function ComposerDictationWaveform({ volume: store }: { volume?: VolumeStore }) {
  const styles = useThemedStyles(createComposerShellStyles);
  const volume = useVolume(store);
  return (
    <View style={styles.waveform}>
      {BAR_DELAYS_MS.map((delayMs, index) => (
        <Pulse key={index} delayMs={delayMs} volume={volume} styles={styles} />
      ))}
    </View>
  );
}

/**
 * The "+" in the capsule's leading slot, with the composer's press feedback. On iOS it opens a
 * native menu; Android shows its own dialog and, while that is open, the "+" pivots 45° into a "×"
 * over `motion.morph` and its label switches to "Close".
 */
export function ComposerAttachButton({
  open,
  actions,
  onAndroidOpen,
}: {
  open: boolean;
  actions: MenuAction[];
  onAndroidOpen: () => void;
}) {
  const tokens = useMobileTokens();
  const reducedMotion = useReducedMotion();
  const rotation = useSharedValue(open ? 45 : 0);
  const { iconStyle, fillStyle, press } = useComposerPress();

  useEffect(() => {
    const target = open ? 45 : 0;
    if (reducedMotion) {
      rotation.value = target;
      return;
    }
    rotation.value = withTiming(target, {
      duration: motion.morph,
      easing: Easing.bezier(0.32, 0.72, 0, 1),
    });
  }, [open, reducedMotion, rotation]);

  const rotationStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <NativeMenu
      compact
      round
      actions={actions}
      accessibilityLabel={open ? t("Close") : t("Attach file")}
      onAndroidOpen={() => {
        selectionHaptic();
        onAndroidOpen();
      }}
      style={{ borderRadius: radii.pill }}
    >
      {/* Passive handlers drive the feedback where the touch reaches React Native (Android); iOS's
          native menu owns its touch, presses its label itself and grows out of it. */}
      <View
        style={{
          width: sizes.composerTarget,
          height: sizes.composerTarget,
          alignItems: "center",
          justifyContent: "center",
        }}
        onTouchStart={() => press(true)}
        onTouchEnd={() => press(false)}
        onTouchCancel={() => press(false)}
      >
        <ComposerPressFill style={fillStyle} />
        {/* Two views: each animated style writes the whole transform, so rotation and press nest. */}
        <Animated.View style={rotationStyle}>
          <Animated.View style={iconStyle}>
            <NativeSymbol
              ios="plus"
              android="add"
              size={22}
              weight="regular"
              color={tokens.foreground}
            />
          </Animated.View>
        </Animated.View>
      </View>
    </NativeMenu>
  );
}

/** One bar of the waveform. With a live `volume` (`-2`..`10`, from the
 * engine's `volumechange`) it tracks that level directly; otherwise it loops
 * a pulse, out of phase with its siblings via `delayMs`. Either way it's
 * frozen (no animated transition, though the level can still jump) under
 * reduced motion. */
function Pulse({
  delayMs,
  volume,
  styles,
}: {
  delayMs: number;
  volume: number | null;
  styles: ReturnType<typeof createComposerShellStyles>;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(reducedMotion ? 0.7 : 0.3);

  useEffect(() => {
    cancelAnimation(progress);
    const level = volume == null ? null : Math.max(0, Math.min(1, volume / 10));
    if (reducedMotion) {
      progress.value = level ?? 0.7;
      return;
    }
    if (level != null) {
      progress.value = withTiming(level, { duration: 100 });
      return;
    }
    progress.value = withDelay(
      delayMs,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 420, easing: Easing.inOut(Easing.ease) }),
          withTiming(0.3, { duration: 420, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(progress);
  }, [delayMs, progress, reducedMotion, volume]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scaleY: 0.4 + progress.value * 0.6 }],
  }));

  return <Animated.View style={[styles.bar, animatedStyle]} />;
}

function createComposerShellStyles() {
  const tokens = mobileTokens();
  const shadows = shadowsForAppearance(resolveMobileAppearance());
  return StyleSheet.create({
    root: {
      minHeight: sizes.composerAttach,
      borderRadius: radii.composer,
      padding: 2,
      justifyContent: "flex-end",
      boxShadow: shadows.composerRest,
    },
    focused: {
      boxShadow: shadows.composerFocus,
    },
    dictating: {
      borderWidth: DICTATION_OUTLINE,
      borderColor: tokens.foreground,
      boxShadow: shadows.composerFocus,
    },
    attachmentsRow: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 10,
      // Air on both sides: a preview or an attachment never touches the text below it.
      paddingTop: 10,
      paddingBottom: 10,
    },
    fieldRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      minHeight: sizes.composerTarget,
    },
    // The "+" target sits in the end cap, concentric with it like the trailing mic.
    withLeading: { paddingStart: 0 },
    withoutLeading: { paddingStart: 12 },
    field: {
      flex: 1,
      minWidth: 0,
    },
    bar: {
      width: 3,
      height: 14,
      borderRadius: 1.5,
      backgroundColor: tokens.foreground,
    },
    waveform: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
      height: sizes.composerTarget,
    },
    dictationRow: {
      flexDirection: "row",
      alignItems: "center",
    },
  });
}
