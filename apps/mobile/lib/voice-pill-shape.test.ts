import { sizes } from "@tangow/ui-tokens";
import { describe, expect, it } from "vitest";
import { AVATAR, END, GAP, NAME_GAP, pillAt, pillStops, START } from "./voice-pill-shape";

const WIDEST = 248;
const RESUME = 94;
const shapes = { Dan: 32, Maximilien: 91, long: 316 };
const stopsOf = (name: number) => pillStops(name, RESUME, WIDEST, 1);

describe("pillStops", () => {
  it("gives a long name all the room that each state leaves", () => {
    const { title, cross, talk } = stopsOf(shapes.long);
    expect(title.name).toBeGreaterThan(cross.name);
    expect(cross).toMatchObject({ width: WIDEST });
    expect(talk).toMatchObject({ width: WIDEST });
    expect(stopsOf(shapes.Maximilien).cross.name).toBe(shapes.Maximilien);
  });

  it.each(Object.values(shapes))(
    "keeps its width when a voice with a name of %i pauses",
    (name) => {
      const { talk, paused } = stopsOf(name);
      expect(paused.width).toBe(talk.width);
    },
  );

  it("drops a name that a pause would leave a few letters of, and gives its room to Resume", () => {
    const { paused, resume } = stopsOf(shapes.long);
    expect(paused.name).toBe(0);
    expect(START + AVATAR + GAP + resume + GAP + sizes.quickReply + END).toBe(WIDEST);
    expect(stopsOf(shapes.Dan)).toMatchObject({ paused: { name: shapes.Dan }, resume: RESUME });
  });

  it("leaves no name rather than less than none on the narrowest phone", () => {
    const { talk, paused } = pillStops(shapes.long, RESUME, 166, 1);
    expect([talk.name, paused.name]).toEqual([0, 0]);
  });
});

describe("pillAt", () => {
  it.each(Object.values(shapes))("never lets the controls reach a name of %i", (name) => {
    const stops = stopsOf(name);
    const steps = Array.from({ length: 21 }, (_, i) => i / 20);
    for (const shown of steps) {
      for (const open of steps) {
        for (const rest of steps) {
          const at = pillAt(stops, shown, open, rest);
          const ends = (START + GAP + sizes.quickReply + END) * at.ends;
          const controls = at.width - AVATAR - NAME_GAP - at.name - ends;
          const resume = stops.resume + GAP - (stops.paused.name ? 0 : NAME_GAP);
          // The controls shrink with the room they have, and the gap before them with it.
          const needed = rest > 0.5 ? resume : GAP + 71;
          expect(controls).toBeGreaterThanOrEqual(needed * open - 0.001);
        }
      }
    }
  });
});
