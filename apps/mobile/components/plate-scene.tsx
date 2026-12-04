import type { PlateBeat, PlateStep } from "@tangow/contracts";
import { plateBeats, plateForward, plateModelConnected, plateStill } from "@tangow/contracts";
import { motion } from "@tangow/ui-tokens";
import { useEffect, useRef, useState } from "react";
import type { ImageSourcePropType, ImageStyle } from "react-native";
import { Image } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/** The clay scene of a step: a plate step, or the paving stone behind sign-in. */
export type Scene = PlateStep | "pave";

const pave: ImageSourcePropType = require("@tangow/avatars/onboarding/pave-1600.webp");
/** The plate frames, up to Dan's closed eyes (18) that blink on the first bot's choice. */
const frames: Partial<Record<number, ImageSourcePropType>> = {
  1: require("@tangow/avatars/onboarding/plateau/p01-1600.webp"),
  2: require("@tangow/avatars/onboarding/plateau/p02-1600.webp"),
  3: require("@tangow/avatars/onboarding/plateau/p03-1600.webp"),
  4: require("@tangow/avatars/onboarding/plateau/p04-1600.webp"),
  5: require("@tangow/avatars/onboarding/plateau/p05-1600.webp"),
  6: require("@tangow/avatars/onboarding/plateau/p06-1600.webp"),
  7: require("@tangow/avatars/onboarding/plateau/p07-1600.webp"),
  8: require("@tangow/avatars/onboarding/plateau/p08-1600.webp"),
  9: require("@tangow/avatars/onboarding/plateau/p09-1600.webp"),
  10: require("@tangow/avatars/onboarding/plateau/p10-1600.webp"),
  11: require("@tangow/avatars/onboarding/plateau/p11-1600.webp"),
  12: require("@tangow/avatars/onboarding/plateau/p12-1600.webp"),
  13: require("@tangow/avatars/onboarding/plateau/p13-1600.webp"),
  14: require("@tangow/avatars/onboarding/plateau/p14-1600.webp"),
  15: require("@tangow/avatars/onboarding/plateau/p15-1600.webp"),
  16: require("@tangow/avatars/onboarding/plateau/p16-1600.webp"),
  17: require("@tangow/avatars/onboarding/plateau/p17-1600.webp"),
  18: require("@tangow/avatars/onboarding/plateau/p18-1600.webp"),
};

/** The step the plate last rested on, kept across screens so the next one plays on from it. */
let restedOn: PlateStep | undefined;

type Plan = { scene: Scene; beats: readonly PlateBeat[]; still: number; awake: boolean };

const BLINK_FRAME = 18;
/** The stills the paving stone leads to: the model step's and the first bot's. */
const AFTER_PAVE = [plateStill.model, plateStill.picker];

const shipped = (beats: readonly PlateBeat[]) => beats.filter(([frame]) => frames[frame]);

/**
 * The scene card's pictures. Moving forward from one plate step to the next plays the
 * frames between their stills; the frames stack in order, so one slow to paint leaves the
 * one before it showing. At rest, the frames toward the next steps are already mounted.
 * `awake` plays the model step's connected frames, then `onAwake` lets the step move on.
 */
export function PlateScene({
  scene,
  style,
  awake = false,
  onAwake,
}: {
  scene: Scene;
  style: ImageStyle;
  awake?: boolean;
  onAwake?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const planFor = (to: Scene): Plan =>
    to === "pave"
      ? { scene: to, beats: [], still: 0, awake: false }
      : {
          scene: to,
          beats: shipped(plateBeats(restedOn, to, reducedMotion)),
          still: plateStill[to],
          awake: false,
        };
  const [plan, setPlan] = useState(() => planFor(scene));
  const [shown, setShown] = useState(0);
  if (plan.scene !== scene) {
    setPlan(planFor(scene));
    setShown(0);
  } else if (awake && !plan.awake && scene !== "pave") {
    const beats = plateModelConnected[reducedMotion ? "reduced" : "motion"];
    setPlan({ scene, beats: shipped(beats), still: beats[beats.length - 1]![0], awake });
    setShown(0);
  }
  const onAwakeRef = useRef(onAwake);
  onAwakeRef.current = onAwake;

  // The frames the plan shows. Its beats wait until every one is decoded: on a route that
  // has just mounted, the first beats would otherwise pass on an empty card.
  const layers =
    plan.scene === "pave" ? [] : [...new Set([...plan.beats.map(([frame]) => frame), plan.still])];
  const [decoded, setDecoded] = useState<ReadonlySet<number>>(() => new Set());
  const decode = (frame: number) =>
    setDecoded((prev) => (prev.has(frame) ? prev : new Set(prev).add(frame)));
  const ready = layers.every((frame) => decoded.has(frame));

  useEffect(() => {
    // The paving stone breaks the sequence: the steps start over after it.
    restedOn = plan.scene === "pave" ? undefined : plan.scene;
    if (!ready) return;
    const beat = plan.beats[shown];
    if (!beat) {
      if (plan.awake) onAwakeRef.current?.();
      return;
    }
    // Each frame holds its time from the frame it is drawn on, so a busy JS thread
    // delays the next frame instead of skipping it.
    let next: ReturnType<typeof setTimeout> | undefined;
    const drawn = requestAnimationFrame(() => {
      next = setTimeout(() => setShown(shown + 1), beat[1]);
    });
    return () => {
      cancelAnimationFrame(drawn);
      clearTimeout(next);
    };
  }, [plan, ready, shown]);

  // Dan blinks once the choice rests on him: eyes closed a beat, every few seconds.
  const [blinking, setBlinking] = useState(false);
  const atRest = shown >= plan.beats.length;
  const blinks = plan.scene === "picker" && !plan.awake && atRest && !reducedMotion;
  useEffect(() => {
    if (!blinks) return;
    let open: ReturnType<typeof setTimeout> | undefined;
    const every = setInterval(() => {
      setBlinking(true);
      open = setTimeout(() => setBlinking(false), motion.blink);
    }, motion.blinkEvery);
    return () => {
      clearInterval(every);
      clearTimeout(open);
      setBlinking(false);
    };
  }, [blinks]);

  if (plan.scene === "pave") {
    // The still the next screen opens on is mounted hidden, so its route change finds it decoded.
    return (
      <>
        <Image source={pave} style={style} />
        {AFTER_PAVE.map((frame) => (
          <Image key={frame} source={frames[frame]} style={[style, { opacity: 0 }]} />
        ))}
      </>
    );
  }
  const playing = shown < plan.beats.length;
  // Once played, the still stands alone; the connected frames end on their own still.
  const showing = playing ? layers : [plan.still];
  // The connected frames keep the next step's frames mounted, so its route finds them decoded.
  const ahead =
    playing && !plan.awake
      ? []
      : [
          ...(plan.scene === "model" && !plan.awake
            ? plateModelConnected.motion.map(([frame]) => frame)
            : []),
          ...Object.entries(plateForward[plan.scene] ?? {}).flatMap(([to, beats]) => [
            ...(beats ?? []).map(([frame]) => frame),
            plateStill[to as PlateStep],
          ]),
        ];
  const hidden = [...new Set(ahead)].filter((frame) => frames[frame] && !showing.includes(frame));
  const top = hidden.length + (playing ? shown : 0);
  // One keyed list, so a frame mounted ahead is the same image once it plays.
  const stack = [...hidden, ...showing].map((frame, index) => (
    <Image
      key={frame}
      source={frames[frame]}
      onLoad={() => decode(frame)}
      onError={() => decode(frame)}
      style={[style, { opacity: index >= hidden.length && index <= top ? 1 : 0 }]}
    />
  ));
  // Mounted hidden while Dan rests, so the blink needs no decode.
  if (blinks) {
    stack.push(
      <Image
        key={BLINK_FRAME}
        source={frames[BLINK_FRAME]}
        style={[style, { opacity: blinking ? 1 : 0 }]}
      />,
    );
  }
  return stack;
}
