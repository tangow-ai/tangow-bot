import { describe, expect, it } from "vitest";
import { sceneCardSize } from "./onboarding-card";

// A 402 pt wide phone with a 24 pt gutter: the card is 354 pt wide, 318.6 pt tall at full 10:9.
const phone = { width: 354, above: 70 };

describe("sceneCardSize", () => {
  it("shows the full card until the layout is measured", () => {
    const card = sceneCardSize({ ...phone, viewport: 0, column: 0 });
    expect(card).toMatchObject({ width: 354, square: 354 });
    expect(card.height).toBeCloseTo(318.6, 1);
    expect(card.imageTop).toBeCloseTo(-23.4, 1);
  });

  it("keeps the full card when the column leaves room for it", () => {
    const card = sceneCardSize({ ...phone, viewport: 800, column: 300 });
    expect(card).toMatchObject({ width: 354, square: 354 });
    expect(card.height).toBeCloseTo(318.6, 1);
  });

  // The clay spans 21% to 89% of the scene's central square: whatever the trim, that band stays inside the card.
  it("keeps the clay whole at full width while trimming the backdrop", () => {
    const card = sceneCardSize({ ...phone, viewport: 600, column: 270 });
    expect(card).toMatchObject({ width: 354, height: 260, square: 354 });
    expect(card.imageTop + 0.21 * card.square).toBeGreaterThanOrEqual(0);
    expect(card.imageTop + 0.89 * card.square).toBeLessThanOrEqual(card.height);
  });

  it("keeps the full width on a low card, the square shrinking into the baked backdrop", () => {
    const card = sceneCardSize({ ...phone, viewport: 500, column: 300 });
    expect(card).toMatchObject({ width: 354, height: 130 });
    expect(card.square).toBeCloseTo(180.6, 1);
    expect(card.imageTop + 0.21 * card.square).toBeGreaterThanOrEqual(0);
    expect(card.imageTop + 0.89 * card.square).toBeLessThanOrEqual(card.height);
  });

  // Twice the square is narrower than the card: the 2:1 scene leaves the card's plate colour on its sides.
  it("never cuts the clay on a card lower than a quarter of its width", () => {
    const card = sceneCardSize({ ...phone, viewport: 450, column: 300 });
    expect(card).toMatchObject({ width: 354, height: 80 });
    expect(2 * card.square).toBeCloseTo(222.2, 1);
    expect(card.imageTop + 0.21 * card.square).toBeGreaterThanOrEqual(0);
    expect(card.imageTop + 0.89 * card.square).toBeLessThanOrEqual(card.height);
  });

  it("collapses to nothing rather than a negative size when the column fills the screen", () => {
    expect(sceneCardSize({ ...phone, viewport: 500, column: 600 })).toMatchObject({
      height: 0,
      square: 0,
      imageTop: 0,
    });
  });
});
