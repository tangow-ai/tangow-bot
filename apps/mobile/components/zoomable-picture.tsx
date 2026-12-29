import { motion } from "@tangow/ui-tokens";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { Size } from "../lib/image-viewer";
import {
  DOUBLE_TAP_ZOOM,
  MAX_ZOOM,
  panLimit,
  resist,
  SNAP_TO_FIT,
  settledZoom,
  zoomAround,
} from "../lib/image-viewer";

/**
 * A picture the finger zooms as Photos does: a pinch follows the fingers 1:1 around their midpoint,
 * a double tap zooms to 2x on the tapped point and back, a pan of the zoomed picture keeps its
 * momentum when let go, and every limit resists rather than stops, then springs back.
 *
 * `fitted` is the picture as drawn inside `frame` at 1x. `onZoomed` reports when the picture
 * settles zoomed in or back to 1x, so the screen can hand its own swipes back.
 */
export function ZoomablePicture({
  frame,
  fitted,
  active,
  reducedMotion,
  zoomed,
  onZoomed,
  children,
}: {
  frame: Size;
  fitted: Size;
  active: boolean;
  reducedMotion: boolean;
  zoomed: boolean;
  onZoomed: (zoomed: boolean) => void;
  children: ReactNode;
}) {
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  // The pinch's start: scale, offset and the content point under the fingers.
  const start = useSharedValue({ scale: 1, x: 0, y: 0, focalX: 0, focalY: 0 });
  const pinching = useSharedValue(false);
  // Where a one-finger pan measures from, moved while a pinch has the picture.
  const panFrom = useSharedValue({ x: 0, y: 0 });

  const settle = {
    duration: motion.pivot,
    dampingRatio: 1,
    reduceMotion: reducedMotion ? ReduceMotion.Always : ReduceMotion.Never,
  };

  // A page swiped away comes back at 1x.
  useEffect(() => {
    if (active) return;
    scale.set(1);
    x.set(0);
    y.set(0);
  }, [active, scale, x, y]);

  const centreX = frame.width / 2;
  const centreY = frame.height / 2;

  /** Springs the picture to `target` scale, keeping (fx, fy) in place and its edges in the frame. */
  const settleAt = (target: number, fx: number, fy: number) => {
    "worklet";
    const ratio = target / scale.get();
    const limit = panLimit(fitted, frame, target);
    const toX = Math.min(limit.x, Math.max(-limit.x, zoomAround(x.get(), fx, ratio)));
    const toY = Math.min(limit.y, Math.max(-limit.y, zoomAround(y.get(), fy, ratio)));
    scale.set(withSpring(target, settle));
    // A picture already inside its edges is left alone, so a pan that let go keeps its glide.
    if (Math.abs(toX - x.get()) > 0.5) x.set(withSpring(toX, settle));
    if (Math.abs(toY - y.get()) > 0.5) y.set(withSpring(toY, settle));
    scheduleOnRN(onZoomed, target > 1);
  };

  const pinch = Gesture.Pinch()
    .onStart((event) => {
      pinching.set(true);
      start.set({
        scale: scale.get(),
        x: x.get(),
        y: y.get(),
        focalX: event.focalX - centreX,
        focalY: event.focalY - centreY,
      });
    })
    .onUpdate((event) => {
      const from = start.get();
      const next = resist(from.scale * event.scale, 1, MAX_ZOOM, 1);
      const ratio = next / from.scale;
      // The content point that was under the fingers stays under them as they move and spread.
      scale.set(next);
      x.set(zoomAround(from.x, from.focalX, ratio) + event.focalX - centreX - from.focalX);
      y.set(zoomAround(from.y, from.focalY, ratio) + event.focalY - centreY - from.focalY);
    })
    .onEnd((event) => {
      pinching.set(false);
      settleAt(settledZoom(scale.get()), event.focalX - centreX, event.focalY - centreY);
    });

  const pan = Gesture.Pan()
    .enabled(zoomed)
    .maxPointers(2)
    // A touch catches a gliding picture.
    .onTouchesDown(() => {
      cancelAnimation(x);
      cancelAnimation(y);
    })
    .onStart(() => {
      panFrom.set({ x: x.get(), y: y.get() });
    })
    .onUpdate((event) => {
      if (pinching.get()) {
        panFrom.set({ x: x.get() - event.translationX, y: y.get() - event.translationY });
        return;
      }
      const limit = panLimit(fitted, frame, settledZoom(scale.get()));
      const from = panFrom.get();
      x.set(resist(from.x + event.translationX, -limit.x, limit.x, frame.width));
      y.set(resist(from.y + event.translationY, -limit.y, limit.y, frame.height));
    })
    .onEnd((event) => {
      // Measured at the scale the picture settles at, which an over-pinch is still springing to.
      const limit = panLimit(fitted, frame, settledZoom(scale.get()));
      const glide = (value: typeof x, velocity: number, max: number) => {
        "worklet";
        const now = value.get();
        // Let go past an edge, it springs back with the finger's speed; inside, it glides.
        if (Math.abs(now) > max) {
          value.set(withSpring(Math.sign(now) * max, { ...settle, dampingRatio: 0.8, velocity }));
        } else {
          value.set(withDecay({ velocity, clamp: [-max, max], rubberBandEffect: true }));
        }
      };
      glide(x, event.velocityX, limit.x);
      glide(y, event.velocityY, limit.y);
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((event, success) => {
      if (!success) return;
      if (scale.get() >= SNAP_TO_FIT) settleAt(1, 0, 0);
      else settleAt(DOUBLE_TAP_ZOOM, event.x - centreX, event.y - centreY);
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
      <View collapsable={false} style={frame}>
        <Animated.View style={[frame, style]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
