import { sizes } from "@tangow/ui-tokens";
import { describe, expect, it } from "vitest";
import {
  AVATAR,
  END,
  GAP,
  HEADER_SIDE,
  NAME_GAP,
  pillAt,
  pillStops,
  START,
} from "./voice-pill-shape";

const [WIDEST, NARROW] = [402, 375].map((screen) => screen - 2 * HEADER_SIDE) as [number, number];
const RESUME = 94;
const shapes = { Dan: 32, Windsor: 65, Maximilien: 91, long: 316 };
const stopsOf = (name: number, widest = WIDEST) => pillStops(name, RESUME, widest, 1);

describe("pillStops", () => {
  it("gives a long name all the room that each state leaves", () => {
    const { title, cross, talk } = stopsOf(shapes.long);
    expect(title.name).toBeGreaterThan(cross.name);
    expect(cross).toMatchObject({ width: WIDEST });
    expect(talk).toMatchObject({ width: WIDEST });
    expect(stopsOf(shapes.Maximilien).cross.name).toBe(shapes.Maximilien);
  });

  it("tightens the bars, then the name, before it cuts one", () => {
    const whole = (name: number, widest: number) => {
      const { talk, bar } = stopsOf(name, widest);
      return { size: Math.round(talk.scale * 17), bar, whole: talk.name === name * talk.scale };
    };
    expect(whole(shapes.Windsor, WIDEST)).toEqual({ size: 17, bar: 3, whole: true });
    expect(whole(shapes.Maximilien, WIDEST)).toEqual({ size: 17, bar: 2, whole: true });
    expect(whole(shapes.Windsor, NARROW)).toEqual({ size: 16, bar: 2, whole: true });
    expect(whole(shapes.long, WIDEST)).toEqual({ size: 15, bar: 2, whole: false });
  });

  it("keeps a name whole beside Resume where a smaller one fits", () => {
    const { paused, resume } = stopsOf(shapes.Windsor);
    expect(paused.name).toBe(shapes.Windsor * paused.scale);
    expect(resume).toBe(RESUME);
  });

  it.each(Object.values(shapes))(
    "keeps its width when a voice with a name of %i pauses",
    (name) => {
      const { talk, paused } = stopsOf(name);
      expect(paused.width).toBe(talk.width);
    },
  );

  it("drops a name that a pause would leave a few letters of, and gives its room to Resume", () => {
    const { paused, resume } = stopsOf(shapes.long, NARROW);
    expect(paused.name).toBe(0);
    expect(START + AVATAR + GAP + resume + GAP + sizes.quickReply + END).toBe(NARROW);
    expect(stopsOf(shapes.Dan)).toMatchObject({ paused: { name: shapes.Dan }, resume: RESUME });
  });

  it("leaves no name rather than less than none on the narrowest phone", () => {
    const { talk, paused } = pillStops(shapes.long, RESUME, 166, 1);
    expect([talk.name, paused.name]).toEqual([0, 0]);
  });
});

describe("pillAt", () => {
  const cases = Object.values(shapes).flatMap((name) => [
    [name, WIDEST] as const,
    [name, NARROW] as const,
  ]);
  it.each(cases)("never lets the controls reach a name of %i in %i", (name, widest) => {
    const stops = stopsOf(name, widest);
    const steps = Array.from({ length: 21 }, (_, i) => i / 20);
    for (const shown of steps) {
      for (const open of steps) {
        for (const rest of steps) {
          const at = pillAt(stops, shown, open, rest);
          const ends = (START + GAP + sizes.quickReply + END) * at.ends;
          const controls = at.width - AVATAR - NAME_GAP - at.name - ends;
          const resume = stops.resume + GAP - (stops.paused.name ? 0 : NAME_GAP);
          const talk = GAP + 9 * stops.bar + GAP + sizes.quickReply;
          // The controls shrink with the room they have, and the gap before them with it.
          const needed = rest > 0.5 ? resume : talk;
          expect(controls).toBeGreaterThanOrEqual(needed * open - 0.001);
        }
      }
    }
  });

  it("never cuts on its way a name that is whole at both ends of it", () => {
    const stops = stopsOf(shapes.Windsor, NARROW);
    for (const open of [0, 0.2, 0.5, 0.8, 1]) {
      const { name, scale } = pillAt(stops, 1, open, 0);
      expect(name).toBeCloseTo(shapes.Windsor * scale);
    }
  });
});
