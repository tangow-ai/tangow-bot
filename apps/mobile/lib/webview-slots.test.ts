import { describe, expect, it } from "vitest";
import { requestWebViewSlot, WEBVIEW_SLOTS } from "./webview-slots";

describe("requestWebViewSlot", () => {
  it("grants up to the budget, then hands a freed slot to the first card waiting", () => {
    const granted: number[] = [];
    const releases = Array.from({ length: WEBVIEW_SLOTS + 2 }, (_, index) =>
      requestWebViewSlot(() => granted.push(index)),
    );
    expect(granted).toEqual(Array.from({ length: WEBVIEW_SLOTS }, (_, index) => index));

    releases[WEBVIEW_SLOTS + 1]?.();
    releases[0]?.();
    expect(granted).toEqual([...Array.from({ length: WEBVIEW_SLOTS }, (_, i) => i), WEBVIEW_SLOTS]);

    for (const release of releases) release();
    const again: number[] = [];
    for (let index = 0; index < WEBVIEW_SLOTS; index += 1) {
      requestWebViewSlot(() => again.push(index))();
    }
    expect(again).toHaveLength(WEBVIEW_SLOTS);
  });
});
