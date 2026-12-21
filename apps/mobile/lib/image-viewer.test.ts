import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearImageViewerPayload,
  holdThreadForViewer,
  imageViewerPayload,
  panLimit,
  resist,
  SNAP_TO_FIT,
  setImageViewerPayload,
  settledZoom,
  useThreadHeldByImageViewer,
  zoomAround,
} from "./image-viewer";

vi.mock("react", () => ({
  useSyncExternalStore: (_subscribe: unknown, read: () => boolean) => read(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios", Version: "26.0" } }));
vi.mock("./chat-motion", () => ({ useChatReducedMotion: () => false }));
vi.mock("./i18n", () => ({ t: (text: string) => text }));

describe("thread hold while the image viewer is open", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("stays held until every viewer has released", () => {
    const releaseFirst = holdThreadForViewer();
    const releaseSecond = holdThreadForViewer();
    expect(useThreadHeldByImageViewer()).toBe(true);

    releaseFirst();
    vi.advanceTimersByTime(700);
    expect(useThreadHeldByImageViewer()).toBe(true);

    releaseSecond();
    vi.advanceTimersByTime(700);
    expect(useThreadHeldByImageViewer()).toBe(false);
  });

  it("lets go only 700 ms after the last release", () => {
    const release = holdThreadForViewer();
    release();
    vi.advanceTimersByTime(699);
    expect(useThreadHeldByImageViewer()).toBe(true);

    vi.advanceTimersByTime(1);
    expect(useThreadHeldByImageViewer()).toBe(false);
  });
});

describe("image viewer payload", () => {
  it("is handed over once and gone after clearing", () => {
    setImageViewerPayload({
      images: [],
      author: "Ada",
      target: { botId: "bot-1" },
      zoomed: true,
    });
    expect(imageViewerPayload()?.author).toBe("Ada");
    expect(imageViewerPayload()?.zoomed).toBe(true);

    clearImageViewerPayload();
    expect(imageViewerPayload()).toBeNull();
  });
});

describe("zoom limits", () => {
  it("passes a value inside its range through and resists past either end", () => {
    expect(resist(30, -50, 50, 400)).toBe(30);
    const past = resist(150, -50, 50, 400);
    expect(past).toBeGreaterThan(50);
    expect(past).toBeLessThan(150);
    expect(resist(-150, -50, 50, 400)).toBeCloseTo(-past);
    // However hard it is pulled, it never goes a whole frame past the edge.
    expect(resist(1e6, -50, 50, 400)).toBeLessThan(450);
  });

  it("lets a barely zoomed picture go back to fit, so the swipe never stays locked", () => {
    expect(settledZoom(1.05)).toBe(1);
    expect(settledZoom(SNAP_TO_FIT)).toBe(SNAP_TO_FIT);
    expect(settledZoom(0.6)).toBe(1);
    expect(settledZoom(2)).toBe(2);
    expect(settledZoom(9)).toBe(4);
  });

  it("keeps the point under the fingers in place as the picture zooms around it", () => {
    // A double tap 100 points right of the centre doubles the picture and moves it 100 points left.
    expect(zoomAround(0, 100, 2)).toBe(-100);
    expect(zoomAround(-100, 100, 0.5)).toBe(0);
  });

  it("lets a zoomed picture move only as far as its edges", () => {
    const frame = { width: 390, height: 600 };
    const fitted = { width: 390, height: 260 };
    expect(panLimit(fitted, frame, 1)).toEqual({ x: 0, y: 0 });
    expect(panLimit(fitted, frame, 2)).toEqual({ x: 195, y: 0 });
    expect(panLimit(fitted, frame, 4)).toEqual({ x: 585, y: 220 });
  });
});
