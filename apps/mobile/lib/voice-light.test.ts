import { motion, voiceLight } from "@tangow/ui-tokens";
import { describe, expect, it } from "vitest";
import { GATHER_MS, lightAt, pillFillAt } from "./voice-light";

const FRAME_MS = 8;
const every = (until: number) =>
  Array.from({ length: Math.ceil(until / FRAME_MS) }, (_, frame) => frame * FRAME_MS);
/** Everything that is lit, as it shows. */
const lit = (light: ReturnType<typeof lightAt>) => [
  light.frame,
  ...light.sweeps.map(({ strength }) => strength),
  light.top,
  light.bottom,
  light.crown,
  light.halo,
];
function largestStep(frames: number[][]) {
  return Math.max(
    ...frames.slice(1).flatMap((frame, i) => frame.map((v, k) => Math.abs(v - frames[i]![k]!))),
  );
}

describe("lightAt", () => {
  it("starts dark and breathes without a jump for as long as the voice opens", () => {
    expect(Math.max(...lit(lightAt(0, 0)))).toBe(0);
    const frames = every(4 * motion.sweep).map((ms) => lit(lightAt(ms, 0)));
    expect(largestStep(frames)).toBeLessThan(0.03);
    expect(Math.max(...frames.flat())).toBeLessThanOrEqual(voiceLight.sweep);
  });

  it("moves a sweep only downwards while it shows", () => {
    const shown = every(2 * motion.sweep)
      .map((ms) => lightAt(ms, 0).sweeps[0]!)
      .filter(({ strength }) => strength > 0);
    expect(shown[0]!.centre).toBeLessThan(0);
    expect(shown.at(-1)!.centre).toBeGreaterThan(1);
    const centres = shown.map(({ centre }) => centre);
    expect(centres).toEqual([...centres].sort((a, b) => a - b));
  });

  it.each([0, 300, 1500, 3200, 5000, 7400])(
    "goes from where it is at %i ms up into the pill, without a jump, and out",
    (ms) => {
      const frames = every(GATHER_MS).map((gathered) => lightAt(ms, gathered));
      expect(largestStep([lit(lightAt(ms, 0)), ...frames.map(lit)])).toBeLessThan(0.06);
      expect(Math.max(...lit(lightAt(ms, GATHER_MS)))).toBeCloseTo(0);
      expect(Math.max(...frames.map(({ crown }) => crown))).toBeGreaterThan(0.45);
    },
  );
});

describe("pillFillAt", () => {
  it("is full only once nothing shines above the pill any more", () => {
    const full = every(GATHER_MS).find((gathered) => pillFillAt(gathered) > 0.99)!;
    const { crown, halo } = lightAt(1500, full);
    expect(Math.max(crown, halo)).toBeLessThan(0.01);
  });

  it("fills the pill as the light arrives, then empties it", () => {
    expect(pillFillAt(0)).toBe(0);
    expect(pillFillAt(motion.gather)).toBe(1);
    expect(pillFillAt(GATHER_MS)).toBe(0);
  });
});
