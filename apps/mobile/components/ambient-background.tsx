import { ambient, ambientFloor } from "@tangow/ui-tokens";
import type { StyleProp, ViewStyle } from "react-native";
import { PixelRatio, StyleSheet, useWindowDimensions, View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useResolvedAppearance } from "../lib/native";
import { hexWithAlpha } from "../lib/stop-contour-math";

/** The grey ambient light behind the thread, so the glass on top has something to blur. */
export function AmbientBackground() {
  const appearance = useResolvedAppearance();
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { experimental_backgroundImage: ambient.narrow[appearance] },
      ]}
    />
  );
}

/** Strips in the edge's fade: enough that a step between two is too faint to see over text. */
const FADE_STRIPS = 16;

/** Where each strip of the edge sits and how much of the ambient it lays over the content. */
function edgeStrips(height: number, solid: number) {
  // The dense part is opaque: text passing under the status bar and the buttons is gone, not faint.
  // `solid` sets its height for buttons that sit on the page itself, not on glass.
  const dense = solid ? Math.min(solid, height) : height * 0.65;
  const edges = Array.from({ length: FADE_STRIPS + 1 }, (_, i) =>
    PixelRatio.roundToNearestPixel(dense + ((height - dense) * i) / FADE_STRIPS),
  );
  const fade = edges.slice(0, -1).map((top, i) => ({
    top,
    height: edges[i + 1]! - top,
    // Eased at both ends, so the fade neither starts nor stops on a visible edge.
    opacity: (1 + Math.cos((Math.PI * (i + 0.5)) / FADE_STRIPS)) / 2,
  }));
  return [{ top: 0, height: edges[0]!, opacity: 1 }, ...fade];
}

/**
 * The ambient laid back over content passing under the transparent bar: dense under the title, so
 * it stays legible over any bubble, then an eased fade. Each strip repeats the ambient where it
 * sits, so at rest the edge cannot be seen; a flat page tone read as a band, since the ambient's
 * light corner is brighter than it. The native scroll-edge effect does not reach the thread's
 * inverted list.
 */
export function ThreadScrollEdge({
  height,
  solid = 0,
  page,
}: {
  height: number;
  solid?: number;
  /**
   * On a full-width page of a pager, its index and the pager's offset in pages: the ambient then
   * stays where the screen's is while the page slides, instead of showing a step between pages.
   */
  page?: { index: number; position: SharedValue<number> };
}) {
  const appearance = useResolvedAppearance();
  // The ambient fills the screen: its gradients are sized by it, so each copy takes its height.
  const { height: screenHeight, width } = useWindowDimensions();
  const still = useAnimatedStyle(() =>
    page ? { transform: [{ translateX: (page.position.get() - page.index) * width }] } : {},
  );
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height }}>
      {edgeStrips(height, solid).map((strip) => (
        <View
          key={strip.top}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: strip.top,
            height: strip.height,
            opacity: strip.opacity,
            overflow: "hidden",
          }}
        >
          <Animated.View
            style={[
              {
                position: "absolute",
                left: 0,
                right: 0,
                top: -strip.top,
                height: screenHeight,
                experimental_backgroundImage: ambient.narrow[appearance],
              },
              still,
            ]}
          />
        </View>
      ))}
    </View>
  );
}

/** The page fading into the ambient under a floating bottom bar, so content doesn't read in the gap. */
export function BottomScrollEdge({
  height,
  fade,
  style,
}: {
  height: number;
  /** How tall the fade is, from the top; below it the edge is solid. Defaults to 70% of the height. */
  fade?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const appearance = useResolvedAppearance();
  const floor = ambientFloor[appearance];
  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height,
          experimental_backgroundImage: `linear-gradient(to bottom, ${hexWithAlpha(floor, 0)} 0%, ${hexWithAlpha(floor, 0.95)} ${fade === undefined ? "70%" : `${fade}px`})`,
        },
        style,
      ]}
    />
  );
}
