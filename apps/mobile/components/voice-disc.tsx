import { motion, radii, sizes, voiceGlyph } from "@tangow/ui-tokens";
import { Pressable, StyleSheet } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { commitHaptic } from "../lib/haptics";
import { t } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { useComposerPress } from "./composer-shell";

const GLYPH = 17;

/** Opens the voice, in the place of Send while the composer is empty. */
export function VoiceDisc({ onPress }: { onPress: () => void }) {
  const tokens = useMobileTokens();
  const { iconStyle, press } = useComposerPress();
  return (
    <Animated.View
      entering={FadeIn.duration(motion.stepIn)}
      exiting={FadeOut.duration(motion.stepOut)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("Voice")}
        onPress={() => {
          commitHaptic();
          onPress();
        }}
        onPressIn={() => press(true)}
        onPressOut={() => press(false)}
        style={styles.target}
      >
        <Animated.View style={[styles.disc, { backgroundColor: tokens.primary }, iconStyle]}>
          <Svg width={GLYPH} height={GLYPH} viewBox={voiceGlyph.viewBox}>
            <Path
              d={voiceGlyph.path}
              fill="none"
              stroke={tokens.primaryForeground}
              strokeWidth={voiceGlyph.strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  target: {
    width: sizes.composerTarget,
    height: sizes.composerTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  disc: {
    width: sizes.composerAction,
    height: sizes.composerAction,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
