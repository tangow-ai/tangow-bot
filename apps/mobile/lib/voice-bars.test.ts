import { describe, expect, it } from "vitest";
import type { DrawnBars } from "./voice-bars";
import { drawBars, RESTING_BARS } from "./voice-bars";

const FRAME_MS = 16;
type Heard = { level?: number; thinking?: boolean; silent?: boolean };

/** Plays the bars for that long and returns every frame. */
function play(from: DrawnBars, ms: number, heard: Heard) {
  const frames = [from];
  for (let at = from.at + FRAME_MS; at <= from.at + ms; at += FRAME_MS) {
    frames.push(
      drawBars(frames.at(-1)!, { at, level: 0, thinking: false, silent: false, ...heard }),
    );
  }
  return frames;
}
const last = (frames: DrawnBars[]) => frames.at(-1)!;
const spoken = () => last(play({ ...RESTING_BARS, at: 1000 }, 400, { level: 0.9 }));

describe("drawBars", () => {
  it("rests without a sound, and follows one without passing the top", () => {
    const quiet = last(play({ ...RESTING_BARS, at: 1000 }, 3000, { level: 0.1 }));
    expect(Math.max(...quiet.heights)).toBeLessThan(0.15);
    const loud = play(quiet, 1000, { level: 1 });
    expect(Math.max(...last(loud).heights)).toBeGreaterThan(0.7);
    expect(Math.max(...loud.flatMap(({ heights }) => heights))).toBeLessThanOrEqual(1);
  });

  it("waits low after a sentence, then sinks", () => {
    const waiting = play(spoken(), 690, {});
    expect(Math.min(...waiting.flatMap(({ heights }) => heights))).toBeCloseTo(0.3);
    expect(Math.max(...last(play(last(waiting), 600, {})).heights)).toBeLessThan(0.02);
  });

  it("sends a low wave from the microphone to the head while the bot thinks", () => {
    const frames = play(last(play(spoken(), 300, {})), 1600, { thinking: true }).slice(20);
    expect(Math.min(...frames.flatMap(({ heights }) => heights))).toBeGreaterThan(0.28);
    const peaks = [4, 3, 2, 1, 0].map((bar) => {
      const heights = frames.map((frame) => frame.heights[bar]!);
      return Math.max(...heights);
    });
    for (const peak of peaks) expect(peak).toBeCloseTo(0.6, 1);
    const crossing = frames.filter(({ heights }) => Math.max(...heights) > 0.55);
    const tallest = crossing.map(({ heights }) => heights.indexOf(Math.max(...heights)));
    const starts = tallest.indexOf(4);
    expect(tallest.slice(starts, tallest.indexOf(0, starts))).toEqual(
      tallest.slice(starts, tallest.indexOf(0, starts)).sort((a, b) => b - a),
    );
  });

  it("does not fall between the wave and the bot's voice", () => {
    const thinking = last(play(spoken(), 2000, { thinking: true }));
    const answering = play(thinking, 300, { level: 0.8 });
    expect(Math.min(...answering.flatMap(({ heights }) => heights))).toBeGreaterThan(0.28);
  });

  it("falls to dots when nothing may be heard", () => {
    const muted = last(play(spoken(), 600, { level: 1, thinking: true, silent: true }));
    expect(Math.max(...muted.heights)).toBeLessThan(0.05);
  });
});
