import { voiceWave } from "@tangow/ui-tokens";

/** Over the faint noise of a silent line, under quiet speech. */
const SOUND_FLOOR = 0.2;
/** The phone reads one loudness about fifteen times a second: each bar takes its share of it. */
const SHARE = [0.62, 1, 1.25, 0.92, 0.58];
const LOUDER_MS = 40;
const QUIETER_MS = 90;

export type DrawnBars = {
  /** Each bar's share of the tallest it can be. */
  heights: number[];
  loudness: number;
  wave: number;
  soundAt: number;
  at: number;
};

export const RESTING_BARS: DrawnBars = {
  heights: SHARE.map(() => 0),
  loudness: 0,
  wave: 0,
  soundAt: Number.NEGATIVE_INFINITY,
  at: 0,
};

/** The next frame of the bars, on the UI thread: the sound, the wait for an answer or the wave. */
export function drawBars(
  from: DrawnBars,
  next: { at: number; level: number; thinking: boolean; silent: boolean },
): DrawnBars {
  "worklet";
  const { at, silent } = next;
  const level = silent ? 0 : next.level;
  const elapsed = Math.max(0, at - from.at);
  const reach = (value: number, target: number, up: number, down: number) =>
    value + (target - value) * (1 - Math.exp(-elapsed / (target > value ? up : down)));
  const loudness = reach(from.loudness, level, LOUDER_MS, QUIETER_MS);
  const wave = reach(
    from.wave,
    next.thinking && !silent ? 1 : 0,
    voiceWave.riseMs,
    voiceWave.fallMs,
  );
  const soundAt = level > SOUND_FLOOR ? at : from.soundAt;
  const holdLeft = (soundAt + voiceWave.holdMs + voiceWave.holdFadeMs - at) / voiceWave.holdFadeMs;
  const held = silent ? 0 : voiceWave.base * Math.min(1, Math.max(0, holdLeft));
  const crest = ((at / voiceWave.msPerBar) % voiceWave.length) - 2;
  const heights = SHARE.map((share, index) => {
    const shiver = 0.78 + 0.22 * Math.sin((at / 1000) * (6 + index * 1.3) + index * 2);
    const fromCrest = (SHARE.length - 1 - index - crest) / voiceWave.spread;
    const waved = voiceWave.base + voiceWave.crest * Math.exp(-(fromCrest ** 2));
    return Math.min(1, Math.max(loudness * share * shiver, held, wave * waved));
  });
  return { heights, loudness, wave, soundAt, at };
}
