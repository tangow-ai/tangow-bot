import pave800 from "@tangow/avatars/onboarding/pave-800.webp";
import pave1600 from "@tangow/avatars/onboarding/pave-1600.webp";
import p01800 from "@tangow/avatars/onboarding/plateau/p01-800.webp";
import p011600 from "@tangow/avatars/onboarding/plateau/p01-1600.webp";
import p02800 from "@tangow/avatars/onboarding/plateau/p02-800.webp";
import p021600 from "@tangow/avatars/onboarding/plateau/p02-1600.webp";
import p03800 from "@tangow/avatars/onboarding/plateau/p03-800.webp";
import p031600 from "@tangow/avatars/onboarding/plateau/p03-1600.webp";
import p04800 from "@tangow/avatars/onboarding/plateau/p04-800.webp";
import p041600 from "@tangow/avatars/onboarding/plateau/p04-1600.webp";
import p05800 from "@tangow/avatars/onboarding/plateau/p05-800.webp";
import p051600 from "@tangow/avatars/onboarding/plateau/p05-1600.webp";
import p06800 from "@tangow/avatars/onboarding/plateau/p06-800.webp";
import p061600 from "@tangow/avatars/onboarding/plateau/p06-1600.webp";
import p07800 from "@tangow/avatars/onboarding/plateau/p07-800.webp";
import p071600 from "@tangow/avatars/onboarding/plateau/p07-1600.webp";
import p08800 from "@tangow/avatars/onboarding/plateau/p08-800.webp";
import p081600 from "@tangow/avatars/onboarding/plateau/p08-1600.webp";
import p09800 from "@tangow/avatars/onboarding/plateau/p09-800.webp";
import p091600 from "@tangow/avatars/onboarding/plateau/p09-1600.webp";
import p10800 from "@tangow/avatars/onboarding/plateau/p10-800.webp";
import p101600 from "@tangow/avatars/onboarding/plateau/p10-1600.webp";
import p11800 from "@tangow/avatars/onboarding/plateau/p11-800.webp";
import p111600 from "@tangow/avatars/onboarding/plateau/p11-1600.webp";
import p12800 from "@tangow/avatars/onboarding/plateau/p12-800.webp";
import p121600 from "@tangow/avatars/onboarding/plateau/p12-1600.webp";
import p13800 from "@tangow/avatars/onboarding/plateau/p13-800.webp";
import p131600 from "@tangow/avatars/onboarding/plateau/p13-1600.webp";
import p14800 from "@tangow/avatars/onboarding/plateau/p14-800.webp";
import p141600 from "@tangow/avatars/onboarding/plateau/p14-1600.webp";
import p15800 from "@tangow/avatars/onboarding/plateau/p15-800.webp";
import p151600 from "@tangow/avatars/onboarding/plateau/p15-1600.webp";
import p16800 from "@tangow/avatars/onboarding/plateau/p16-800.webp";
import p161600 from "@tangow/avatars/onboarding/plateau/p16-1600.webp";
import p17800 from "@tangow/avatars/onboarding/plateau/p17-800.webp";
import p171600 from "@tangow/avatars/onboarding/plateau/p17-1600.webp";
import p18800 from "@tangow/avatars/onboarding/plateau/p18-800.webp";
import p181600 from "@tangow/avatars/onboarding/plateau/p18-1600.webp";
import type { PlateBeat, PlateStep } from "@tangow/contracts";
import { plateBeats, plateForward, plateModelConnected, plateStill } from "@tangow/contracts";
import { motion } from "@tangow/ui-tokens";
import type { OnboardingFrameProps } from "@tangow/ui-web";
import { OnboardingFrame, usePrefersReducedMotion } from "@tangow/ui-web";
import type { CSSProperties, Ref } from "react";
import { useEffect, useRef, useState } from "react";
import { useNavigationType } from "react-router-dom";
import { desktopBridge } from "../lib/desktop";
import { WindowChrome } from "./WindowChrome";

export type Picture = readonly [small: string, large: string];

/** The plate's frames, one to a still or a beat of a step. */
const plate: Partial<Record<number, Picture>> = {
  1: [p01800, p011600],
  2: [p02800, p021600],
  3: [p03800, p031600],
  4: [p04800, p041600],
  5: [p05800, p051600],
  6: [p06800, p061600],
  7: [p07800, p071600],
  8: [p08800, p081600],
  9: [p09800, p091600],
  10: [p10800, p101600],
  11: [p11800, p111600],
  12: [p12800, p121600],
  13: [p13800, p131600],
  14: [p14800, p141600],
  15: [p15800, p151600],
  16: [p16800, p161600],
  17: [p17800, p171600],
  /** Dan's eyes closed, for his blink on the bot choice. */
  18: [p18800, p181600],
};

const sizes = "(max-width: 860px) calc(100vw - 48px), 55vw";
/** The descriptors name the side of each 2:1 scene's central square, its height. */
const srcSet = ([small, large]: Picture) => `${small} 800w, ${large} 1600w`;

/** `focus`, a share of the trim, keeps the clay in frame when a short phone trims the card's height. */
export function Scene({
  picture,
  focus,
  hidden,
  onLoad,
  ref,
}: {
  picture: Picture;
  focus?: number;
  hidden?: boolean;
  onLoad?: () => void;
  ref?: Ref<HTMLImageElement>;
}) {
  return (
    <img
      ref={ref}
      draggable={false}
      style={focus === undefined ? undefined : ({ "--focus": focus } as CSSProperties)}
      src={picture[0]}
      srcSet={srcSet(picture)}
      sizes={sizes}
      alt=""
      hidden={hidden}
      onLoad={onLoad}
    />
  );
}

/** The step the plate last rested on, kept across the route change and any loading between two steps. */
let restedOn: PlateStep | undefined;

/** Leaving the steps (for the app, or a screen off the plate) breaks the sequence. */
export function forgetPlate() {
  restedOn = undefined;
}

function Pave() {
  useEffect(forgetPlate, []);
  return <Scene picture={[pave800, pave1600]} />;
}

export const paveScene = <Pave />;
/** Frames decoded ahead: a transition shows only these and never waits for the rest. */
const decoded = new Set<number>();
const BLINK_FRAME = 18;

/** Fetches a picture at the size the card will ask for, so it is cached when it shows. */
export function preloadPicture(picture: Picture): HTMLImageElement {
  const image = new Image();
  image.sizes = sizes;
  image.srcset = srcSet(picture);
  image.src = picture[0];
  return image;
}

function preload(frame: number) {
  const picture = plate[frame];
  if (!picture || decoded.has(frame)) return;
  preloadPicture(picture)
    .decode()
    .then(
      () => decoded.add(frame),
      () => {},
    );
}

/** Once a step's still is in: the frames toward every step it moves forward to, and their stills. */
function preloadForward(step: PlateStep) {
  if (step === "model") for (const [frame] of plateModelConnected.motion) preload(frame);
  for (const [to, beats] of Object.entries(plateForward[step] ?? {})) {
    for (const [frame] of beats) preload(frame);
    preload(plateStill[to as PlateStep]);
  }
}

type Plan = { step: PlateStep; beats: readonly PlateBeat[]; still: number; awake: boolean };

const decodedOnly = (beats: readonly PlateBeat[]) => beats.filter(([frame]) => decoded.has(frame));

/**
 * The clay plate of a step: its still, after the frames from the previous step when
 * the person moved forward with a link or a button. The frames stack in order, so a
 * frame slow to paint leaves the one before it showing. `awake` plays the model
 * step's connected frames, then `onAwake` lets the step move on.
 */
export function PlateScene({
  step,
  focus,
  awake = false,
  onAwake,
}: {
  step: PlateStep;
  focus?: number;
  awake?: boolean;
  onAwake?: () => void;
}) {
  const replayed = useNavigationType() === "POP";
  const reducedMotion = usePrefersReducedMotion();
  const planFor = (to: PlateStep): Plan => ({
    step: to,
    beats: decodedOnly(plateBeats(replayed ? undefined : restedOn, to, reducedMotion)),
    still: plateStill[to],
    awake: false,
  });
  const [plan, setPlan] = useState(() => planFor(step));
  const [shown, setShown] = useState(0);
  if (plan.step !== step) {
    setPlan(planFor(step));
    setShown(0);
  } else if (awake && !plan.awake) {
    const beats = plateModelConnected[reducedMotion ? "reduced" : "motion"];
    setPlan({ step, beats: decodedOnly(beats), still: beats[beats.length - 1]![0], awake });
    setShown(0);
  }
  const onAwakeRef = useRef(onAwake);
  onAwakeRef.current = onAwake;

  useEffect(() => {
    restedOn = plan.step;
    const played = () => {
      if (plan.awake) onAwakeRef.current?.();
    };
    if (!plan.beats.length) played();
    let at = 0;
    const timers = plan.beats.map(([, ms], index) => {
      at += ms;
      return setTimeout(() => {
        setShown(index + 1);
        if (index === plan.beats.length - 1) played();
      }, at);
    });
    return () => timers.forEach(clearTimeout);
  }, [plan]);

  // Dan blinks once the bot choice rests on him: eyes closed a beat, every few seconds.
  const [blinking, setBlinking] = useState(false);
  const atRest = shown >= plan.beats.length;
  useEffect(() => {
    if (plan.step !== "picker" || plan.awake || !atRest || reducedMotion) return;
    preload(BLINK_FRAME);
    let open: ReturnType<typeof setTimeout> | undefined;
    const every = setInterval(() => {
      if (!decoded.has(BLINK_FRAME)) return;
      setBlinking(true);
      open = setTimeout(() => setBlinking(false), motion.blink);
    }, motion.blinkEvery);
    return () => {
      clearInterval(every);
      clearTimeout(open);
      setBlinking(false);
    };
  }, [plan, atRest, reducedMotion]);

  const still = plate[plan.still];
  return (
    <>
      {/* Once played, the still stands alone: the frames are not kept decoded. */}
      {shown < plan.beats.length &&
        plan.beats.map(([frame], index) => {
          const picture = plate[frame];
          return picture ? (
            <Scene key={frame} picture={picture} focus={focus} hidden={index > shown} />
          ) : null;
        })}
      {still ? (
        <Scene
          key="still"
          picture={still}
          focus={focus}
          hidden={plan.beats.length > shown}
          onLoad={() => preloadForward(plan.step)}
        />
      ) : null}
      {blinking ? <Scene key="blink" picture={plate[BLINK_FRAME]!} focus={focus} /> : null}
    </>
  );
}

/** The plate held on the step it last rested on, while the next step loads; empty on a direct visit. */
export function RestingScene() {
  return restedOn ? <PlateScene step={restedOn} /> : null;
}

/** Every step before an account exists, with the desktop app's window controls. */
export function OnboardingScreen(props: Omit<OnboardingFrameProps, "chrome">) {
  return <OnboardingFrame {...props} chrome={desktopBridge() ? <WindowChrome /> : null} />;
}
