import { describe, expect, it } from "vitest";
import { pinnedJumpOffset } from "./pinned-jump";

const composer = 160;
const top = 108;

describe("pinnedJumpOffset", () => {
  it("waits for the viewport and for content reaching past the row and the composer", () => {
    expect(
      pinnedJumpOffset({ rowY: 900, rowHeight: 200, viewport: 0, content: 2000 }, composer, top),
    ).toBeNull();
    expect(
      pinnedJumpOffset({ rowY: 900, rowHeight: 200, viewport: 852, content: 1200 }, composer, top),
    ).toBeNull();
  });

  it("stops at the page's end, so a card at the end shows whole above the composer", () => {
    // The row's top would go to 792, but the page ends at 1260: the card ends 160 above the bottom.
    expect(
      pinnedJumpOffset({ rowY: 900, rowHeight: 200, viewport: 852, content: 1260 }, composer, top),
    ).toBe(408);
  });

  it("puts a card taller than the screen with its top just under the header", () => {
    expect(
      pinnedJumpOffset({ rowY: 900, rowHeight: 1400, viewport: 852, content: 2460 }, composer, top),
    ).toBe(792);
  });

  it("does not scroll above the page's start", () => {
    expect(
      pinnedJumpOffset({ rowY: 60, rowHeight: 200, viewport: 852, content: 2000 }, composer, top),
    ).toBe(0);
  });
});
