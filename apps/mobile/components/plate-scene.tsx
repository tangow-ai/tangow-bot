import type { PlateBeat, PlateStep } from "@tangow/contracts";
import { plateBeats, plateForward, plateStill } from "@tangow/contracts";
import { useEffect, useState } from "react";
import type { ImageSourcePropType, ImageStyle } from "react-native";
import { Image } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** The clay scene of a step: a plate step, or the paving stone behind sign-in. */
export type Scene = PlateStep | "pave";

const pave: ImageSourcePropType = require("@tangow/avatars/onboarding/pave-1600.webp");
/** The plate frames the steps before an account reach; the later ones ship with their steps. */
const frames: Partial<Record<number, ImageSourcePropType>> = {
  1: require("@tangow/avatars/onboarding/plateau/p01-1600.webp"),
  2: require("@tangow/avatars/onboarding/plateau/p02-1600.webp"),
  3: require("@tangow/avatars/onboarding/plateau/p03-1600.webp"),
  4: require("@tangow/avatars/onboarding/plateau/p04-1600.webp"),
};

type Plan = { scene: Scene; beats: readonly PlateBeat[] };

/**
 * The scene card's pictures. Moving forward from one plate step to the next plays the
 * frames between their stills; the frames stack in order, so one slow to paint leaves the
 * one before it showing. At rest, the frames toward the next steps are already mounted.
 */
export function PlateScene({ scene, style }: { scene: Scene; style: ImageStyle }) {
  const reducedMotion = useReducedMotion();
  const [plan, setPlan] = useState<Plan>({ scene, beats: [] });
  const [shown, setShown] = useState(0);
  if (plan.scene !== scene) {
    const from = plan.scene === "pave" ? undefined : plan.scene;
    const beats = scene === "pave" ? [] : plateBeats(from, scene, reducedMotion);
    setPlan({ scene, beats: beats.filter(([frame]) => frames[frame]) });
    setShown(0);
  }

  useEffect(() => {
    let at = 0;
    const timers = plan.beats.map(([, ms], index) => {
      at += ms;
      return setTimeout(() => setShown(index + 1), at);
    });
    return () => timers.forEach(clearTimeout);
  }, [plan]);

  if (plan.scene === "pave") return <Image source={pave} style={style} />;
  const still = plateStill[plan.scene];
  const playing = shown < plan.beats.length;
  // Once played, the still stands alone.
  const layers = playing ? [...plan.beats.map(([frame]) => frame), still] : [still];
  const ahead = playing
    ? []
    : Object.entries(plateForward[plan.scene] ?? {}).flatMap(([to, beats]) => [
        ...(beats ?? []).map(([frame]) => frame),
        plateStill[to as PlateStep],
      ]);
  const hidden = [...new Set(ahead)].filter((frame) => frames[frame] && !layers.includes(frame));
  const top = hidden.length + (playing ? shown : 0);
  // One keyed list, so a frame mounted ahead is the same image once it plays.
  return [...hidden, ...layers].map((frame, index) => (
    <Image
      key={frame}
      source={frames[frame]}
      style={[style, { opacity: index >= hidden.length && index <= top ? 1 : 0 }]}
    />
  ));
}
