import { useAnimatedReaction } from "react-native-reanimated";
import { useReanimatedTransitionProgress } from "react-native-screens/reanimated";
import { voicePlace } from "./phone-voice";

/**
 * Called in a screen that shows the voice's conversation: the pill follows how much of it has left,
 * under the finger during the back gesture, and back again if it is cancelled. Needs the navigator
 * inside `ReanimatedScreenProvider`.
 */
export function useVoicePlace(follows: boolean) {
  const { progress, closing } = useReanimatedTransitionProgress();
  useAnimatedReaction(
    () => (closing.get() ? progress.get() : 1 - progress.get()),
    (left, before) => {
      if (!follows || before === null || left === before) return;
      // A tab change has no transition, only its two ends: `VoiceLayer` moves the pill.
      if (Math.abs(left - before) < 0.5) voicePlace.set(left);
    },
  );
}
