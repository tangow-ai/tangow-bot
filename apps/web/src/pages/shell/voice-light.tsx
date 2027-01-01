import type { SpaceBot } from "@tangow/contracts";
import { characterById } from "@tangow/contracts";
import { motion, voiceLight } from "@tangow/ui-tokens";
import type { CSSProperties } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import type { LiveVoice } from "./use-voice";
import { openPillBox, shownPill } from "./voice-pill-travel";

const HIDDEN = { opacity: 0 };
const CROWN_OPEN = { transform: "scaleX(3)" };

/**
 * The light on the window's edges while the voice opens in its own conversation. Once the voice is
 * on it goes back up into the pill; whatever else ends the opening puts it out.
 */
export function VoiceLight({
  phase,
  character,
}: {
  /** Null without a voice, or away from its conversation. */
  phase: LiveVoice["phase"] | null;
  character: SpaceBot["avatarCharacter"] | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [tint, setTint] = useState<string | null>(null);
  const opening = phase === "opening";
  if (opening && !tint) {
    const clay: keyof typeof voiceLight.tint = characterById(character).shape;
    setTint(`var(--voice-light-${clay})`);
  }

  useLayoutEffect(() => {
    const light = ref.current;
    if (!light || opening) return;
    const out = () => setTint(null);
    const pill = phase === "on" ? shownPill() : null;
    if (pill && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return gather(light, pill, out);
    light.animate(HIDDEN, { duration: motion.stepOut, fill: "forwards" }).onfinish = out;
  }, [opening, phase]);

  if (!tint) return null;
  return (
    <div
      ref={ref}
      data-testid="voice-light"
      data-opening={opening || undefined}
      aria-hidden="true"
      className="rk-voice-light pointer-events-none fixed inset-0 z-60 overflow-hidden"
      style={{ "--voice-light": tint } as CSSProperties}
    >
      <span className="rk-voice-light-frame" />
      <span className="rk-voice-light-sweep">
        <span className="rk-voice-light-frame" />
      </span>
      <span className="rk-voice-light-sweep">
        <span className="rk-voice-light-frame" />
      </span>
      <span className="rk-voice-light-crown" />
    </div>
  );
}

/** From wherever it is, the light goes up both sides, then along the top into the pill. */
function gather(light: HTMLElement, pill: HTMLElement, out: () => void) {
  const rise = { duration: motion.gather, easing: "ease-in-out", fill: "forwards" } as const;
  const [frame, ...rest] = light.children as HTMLCollectionOf<HTMLElement>;
  const crown = rest.pop()!;
  const strength = (sweep: Element) => Number(getComputedStyle(sweep).opacity);
  const [nearest, other] = rest.sort((a, b) => strength(b) - strength(a));

  frame!.animate(HIDDEN, { ...rise, duration: motion.arrive });
  other!.animate(HIDDEN, { ...rise, duration: motion.arrive });
  const up = { ...rise, duration: motion.gather - motion.fill };
  nearest!.animate({ transform: "translateY(-40%)" }, up);
  nearest!.firstElementChild!.animate({ transform: "translateY(80%)" }, up);
  const full = { opacity: voiceLight.sweep, easing: "ease-in-out" };
  nearest!.animate(
    [{ ...full, offset: 0.4 }, { ...full, offset: 0.5 }, { ...HIDDEN, offset: 0.9 }, HIDDEN],
    rise,
  );

  const { left, width } = openPillBox(pill);
  const centre = left + width / 2;
  const reach = Math.max(centre, window.innerWidth - centre);
  crown.style.left = `${centre - reach}px`;
  crown.style.width = `${2 * reach}px`;
  crown.animate([CROWN_OPEN, { ...CROWN_OPEN, offset: 0.35 }, { transform: "none" }], rise);
  crown.animate(
    [
      HIDDEN,
      { ...HIDDEN, offset: 0.3 },
      { ...full, opacity: 0.75 * voiceLight.sweep, offset: 0.7 },
      HIDDEN,
    ],
    {
      duration: motion.gather,
    },
  ).onfinish = out;

  const tint = light.style.getPropertyValue("--voice-light");
  const glass = getComputedStyle(pill).backgroundColor;
  const filled = { backgroundColor: `color-mix(in srgb, ${tint} 65%, ${glass})` };
  const fill = pill.animate([{}, { ...filled, offset: 0.4 }, { ...filled, offset: 0.55 }, {}], {
    delay: motion.gather - motion.arrive,
    duration: motion.flight,
    easing: "ease-in-out",
  });
  return () => fill.cancel();
}
