import type { SharedValue } from "react-native-reanimated";
import { useAnimatedReaction } from "react-native-reanimated";
import { useReanimatedTransitionProgress } from "react-native-screens/reanimated";

/**
 * Called in the screen of the voice's conversation: `place` follows how much of it has left, under
 * the finger during the back gesture and back again if it is cancelled. It needs the navigator
 * inside `ReanimatedScreenProvider`. A screen closed from code sends no progress: whoever wires this
 * moves `place` to 1 when the screen unmounts.
 */
export function useVoicePlace(place: SharedValue<number>) {
  const { progress, closing } = useReanimatedTransitionProgress();
  useAnimatedReaction(
    () => (closing.get() ? progress.get() : 1 - progress.get()),
    (left) => place.set(left),
  );
}
