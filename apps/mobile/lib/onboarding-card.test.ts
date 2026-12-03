import { describe, expect, it } from "vitest";
import { sceneCardSize } from "./onboarding-card";

// A 402 pt wide phone: the card is 370 pt wide, 333 pt tall at full 10:9.
const phone = { width: 402, above: 70 };

describe("sceneCardSize", () => {
  it("shows the full card until the layout is measured", () => {
    const card = sceneCardSize({ ...phone, viewport: 0, column: 0 });
    expect(card).toMatchObject({ width: 370, height: 333 });
    expect(card.imageTop).toBeCloseTo(-24.4, 1);
  });

  it("keeps the full card when the column leaves room for it", () => {
    expect(sceneCardSize({ ...phone, viewport: 800, column: 300 })).toMatchObject({
      width: 370,
      height: 333,
    });
  });

  // The clay spans 21% to 89% of the square scene: whatever the trim, that band stays inside the card.
  it("keeps the clay whole at full width while trimming the backdrop", () => {
    const card = sceneCardSize({ ...phone, viewport: 600, column: 260 });
    expect(card).toMatchObject({ width: 370, height: 270 });
    expect(card.imageTop + 0.21 * card.width).toBeGreaterThanOrEqual(0);
    expect(card.imageTop + 0.89 * card.width).toBeLessThanOrEqual(card.height);
  });

  it("narrows the card rather than cut the clay", () => {
    const card = sceneCardSize({ ...phone, viewport: 500, column: 300 });
    expect(card.height).toBe(130);
    expect(card.width).toBeCloseTo(180.6, 1);
    expect(card.imageTop + 0.21 * card.width).toBeGreaterThanOrEqual(0);
    expect(card.imageTop + 0.89 * card.width).toBeLessThanOrEqual(card.height);
  });

  it("collapses to nothing rather than a negative size when the column fills the screen", () => {
    expect(sceneCardSize({ ...phone, viewport: 500, column: 600 })).toEqual({
      width: 0,
      height: 0,
      imageTop: 0,
    });
  });
});
