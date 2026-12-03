import { describe, expect, it } from "vitest";
import { sceneCardSize } from "./onboarding-card";

// A 402 pt wide phone: the card is 370 pt wide, 333 pt tall at full 10:9.
const phone = { width: 402, above: 70 };

describe("sceneCardSize", () => {
  it("shows the full card until the layout is measured", () => {
    expect(sceneCardSize({ ...phone, viewport: 0, column: 0 })).toEqual({
      width: 370,
      height: 333,
      imageHeight: 333,
      imageTop: 0,
    });
  });

  it("keeps the full card when the column leaves room for it", () => {
    expect(sceneCardSize({ ...phone, viewport: 800, column: 300 })).toMatchObject({
      width: 370,
      height: 333,
    });
  });

  it("trims the card's height at full width before it would reach the clay", () => {
    const card = sceneCardSize({ ...phone, viewport: 600, column: 300 });
    expect(card).toMatchObject({ width: 370, height: 230, imageHeight: 333 });
    expect(card.imageTop).toBeCloseTo(-82.4);
  });

  it("narrows the card once the trim would pass 10:6.1", () => {
    const card = sceneCardSize({ ...phone, viewport: 500, column: 300 });
    expect(card.height).toBe(130);
    expect(card.width).toBeCloseTo(213.1, 1);
    expect(card.imageHeight).toBeCloseTo(191.8, 1);
  });

  it("collapses to nothing rather than a negative size when the column fills the screen", () => {
    expect(sceneCardSize({ ...phone, viewport: 500, column: 600 })).toEqual({
      width: 0,
      height: 0,
      imageHeight: 0,
      imageTop: 0,
    });
  });
});
