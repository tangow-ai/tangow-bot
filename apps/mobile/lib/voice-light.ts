import { motion, voiceLight } from "@tangow/ui-tokens";

/** How far a sweep's light is felt up and down from its centre, in heights of the screen. */
const SWEEP_REACH = 0.304;
const ABOVE = -0.18;
const BELOW = 1.24;
const CROWN = 0.75 * voiceLight.sweep;
const HALO = 0.8;
/** The pill fills with the light while the last of it arrives. */
const FILL_AT = motion.gather - motion.arrive;
/** From the voice being on to the last of the light in the pill, in ms. */
export const GATHER_MS = FILL_AT + motion.flight;

const soft = (share: number) => {
  "worklet";
  const k = Math.min(1, Math.max(0, share));
  return k * k * (3 - 2 * k);
};
const mix = (from: number, to: number, share: number) => {
  "worklet";
  return from + (to - from) * share;
};
/** How lit an edge of the screen is, that far from a sweep's centre. */
const near = (distance: number) => {
  "worklet";
  return Math.exp(-((distance / SWEEP_REACH) ** 2));
};

/** One of the two lights that take turns going down the sides, `ms` after the first began. */
function sweepAt(ms: number, turn: number) {
  "worklet";
  const since = ms - turn * motion.sweep;
  if (since < 0) return { strength: 0, centre: ABOVE };
  const share = (since % (2 * motion.sweep)) / (2 * motion.sweep);
  const strength = soft(share / 0.09) * (1 - soft((share - 0.36) / 0.265));
  const way = Math.min(1, share / 0.625);
  return { strength, centre: mix(ABOVE, BELOW, 0.35 * way + 0.65 * soft(way)) };
}

/**
 * The light of an opening voice at one frame, on the UI thread. `ms` is how long it has been
 * opening, and stops once the voice is on; `gathered` is the time since, 0 until then: wherever the
 * light is, it goes up both sides, closes along the top and enters the pill.
 */
export function lightAt(ms: number, gathered: number) {
  "worklet";
  const share = gathered / motion.gather;
  const fading = 1 - soft(gathered / motion.arrive);
  const first = sweepAt(ms, 0);
  const second = sweepAt(ms, 1);
  const sweeps = [first, second].map((sweep, turn) => {
    const nearest = (first.strength >= second.strength ? 0 : 1) === turn;
    if (!nearest) return { ...sweep, strength: sweep.strength * fading };
    return {
      strength: mix(sweep.strength, 1, soft(share / 0.4)) * (1 - soft((share - 0.5) / 0.4)),
      centre: mix(sweep.centre, -0.22, soft(gathered / (motion.gather - motion.fill))),
    };
  });
  const edge = (at: number) =>
    voiceLight.sweep * Math.max(...sweeps.map((s) => s.strength * near(s.centre - at)));
  const frame = voiceLight.frame * soft(ms / motion.gather) * fading;
  const passing = Math.max(...sweeps.map((s) => s.strength * Math.min(1, 1 - s.centre / 0.3)));
  return {
    frame,
    sweeps: sweeps.map((sweep) => ({ ...sweep, strength: voiceLight.sweep * sweep.strength })),
    top: edge(0),
    bottom: edge(1),
    crown: CROWN * soft((share - 0.3) / 0.4) * (1 - soft((share - 0.65) / 0.26)),
    /** Around the island: lit by each sweep that leaves it, then by all of the light as it goes in. */
    halo: Math.max(
      frame / 2,
      voiceLight.sweep * passing * fading,
      HALO * soft((share - 0.17) / 0.36) * (1 - soft((share - 0.53) / 0.38)),
    ),
    crownWidth: mix(3, 1, soft((share - 0.35) / 0.65)),
  };
}

/** How full of light the pill is, from 0 to 1, `gathered` ms after the voice is on. */
export function pillFillAt(gathered: number) {
  "worklet";
  const share = (gathered - FILL_AT) / motion.flight;
  return soft(share / 0.4) * (1 - soft((share - 0.55) / 0.45));
}
