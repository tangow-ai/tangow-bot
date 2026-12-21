import type { StackImage } from "@tangow/core";
import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import type { MobileArtifactTarget } from "./artifact-open";
import { useChatReducedMotion } from "./chat-motion";
import type { t as Translate } from "./i18n";

/** Where the viewer route lives: the stack's link navigates here so the zoom transition can attach. */
export const IMAGE_VIEWER_HREF = "/image-viewer";

/** What a tap on a stack hands the viewer. The list is the stack as it was when opened; a later arrival never changes it. */
export type ImageViewerPayload = {
  /** Newest to oldest, as the stack is piled: the viewer opens on the first. */
  images: readonly StackImage[];
  author: string;
  target: MobileArtifactTarget;
  /**
   * The viewer opened through the stack's zoom link, so the system's transition (and its drag
   * down) closes it, and it holds the thread's rows while it is on screen. Otherwise it closes by
   * its own drag.
   */
  zoomed?: boolean;
  /** Where the Library goes from its viewer: to the message the image came with. */
  onShowInConversation?: () => void;
  /** A Library pile: its version picker, and the payload each version opens. */
  versions?: {
    menu: (trigger: ReactNode, onPick: (next: ImageViewerPayload) => void) => ReactNode;
  };
};

let payload: ImageViewerPayload | null = null;
let holds = 0;
const listeners = new Set<() => void>();

function changeHolds(by: 1 | -1): void {
  holds += by;
  for (const listener of listeners) listener();
}

export function setImageViewerPayload(next: ImageViewerPayload): void {
  payload = next;
}

export function imageViewerPayload(): ImageViewerPayload | null {
  return payload;
}

export function clearImageViewerPayload(): void {
  payload = null;
}

/**
 * How long the thread stays held after the viewer unmounts. Closing with the X unmounts it as the
 * system's dismissal starts, and the zoom source stays hidden until that animation ends.
 */
const HOLD_AFTER_CLOSE_MS = 700;

/**
 * The thread keeps its rows from the moment the viewer is on screen. The returned release is for
 * when the viewer has unmounted, and lets the thread go once the dismissal has finished and the
 * zoom source is on screen again. Each viewer holds once, so a second one never releases the first's
 * hold.
 */
export function holdThreadForViewer(): () => void {
  changeHolds(1);
  return () => {
    setTimeout(() => changeHolds(-1), HOLD_AFTER_CLOSE_MS);
  };
}

/** True while a viewer opened from the thread is on screen: the thread draws the rows it had. */
export function useThreadHeldByImageViewer(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => holds > 0,
  );
}

/** What assistive tech says for the image at position `n` of a stack: never its file name. */
export function imageLabel(t: typeof Translate, n: number, total: number, author: string): string {
  return total > 1
    ? t("Image {n} of {total}, from {author}", { n, total, author })
    : t("Image, from {author}", { author });
}

export function imageKey(image: StackImage): string {
  return `${image.messageId}:${image.artifactId}`;
}

/**
 * Whether the viewer opens and closes with the system's zoom transition, whose own drag-down
 * closes it: iOS 18 and later, and not under Reduce Motion. Without it the viewer closes by its
 * own drag.
 */
export function useImageZoom(): boolean {
  const reducedMotion = useChatReducedMotion();
  return (
    !reducedMotion && Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) >= 18
  );
}

/** Where dragging the viewer down closes it: far enough, or fast enough. */
export const CLOSE_DISTANCE = 120;
export const CLOSE_VELOCITY = 800;

export type Size = { width: number; height: number };
export type Rect = Size & { left: number; top: number };

/** The picture fitted whole and centred in `area`, as `contain` draws it. */
export function containRect(area: Size, natural: Size): Rect {
  const scale = Math.min(area.width / natural.width, area.height / natural.height);
  const width = natural.width * scale;
  const height = natural.height * scale;
  return { left: (area.width - width) / 2, top: (area.height - height) / 2, width, height };
}

/** How far a pinch can zoom a picture in, and where a double tap takes it. */
export const MAX_ZOOM = 4;
export const DOUBLE_TAP_ZOOM = 2;
/** Below this a zoom goes back to fit: a picture left barely zoomed would only lock the swipe. */
export const SNAP_TO_FIT = 1.1;

/** The scale a zoom settles at once the fingers lift: within its range, and fitted near 1x. */
export function settledZoom(scale: number): number {
  "worklet";
  const held = Math.min(MAX_ZOOM, Math.max(1, scale));
  return held < SNAP_TO_FIT ? 1 : held;
}

/** The offset that keeps the content under `focal` in place while the scale changes by `ratio`. */
export function zoomAround(offset: number, focal: number, ratio: number): number {
  "worklet";
  return focal - (focal - offset) * ratio;
}

/**
 * Past an edge, content moves less the further it is pulled, as iOS lets a scroll view resist:
 * never more than `dimension` beyond it.
 */
function rubberBand(overshoot: number, dimension: number): number {
  "worklet";
  const pulled = (1 - 1 / ((Math.abs(overshoot) * 0.55) / dimension + 1)) * dimension;
  return overshoot < 0 ? -pulled : pulled;
}

/** `value` held between `min` and `max`, resisting rather than stopping past either. */
export function resist(value: number, min: number, max: number, dimension: number): number {
  "worklet";
  if (value < min) return min + rubberBand(value - min, dimension);
  if (value > max) return max + rubberBand(value - max, dimension);
  return value;
}

/** How far a zoomed picture can move from the centre before an edge of it comes into the frame. */
export function panLimit(fitted: Size, frame: Size, scale: number): { x: number; y: number } {
  "worklet";
  return {
    x: Math.max(0, (fitted.width * scale - frame.width) / 2),
    y: Math.max(0, (fitted.height * scale - frame.height) / 2),
  };
}
