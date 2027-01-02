import { FACE_POINTER_MS } from "@tangow/contracts";

/** What every live face reads on a frame: the motion preference and a recent pointer. */
export interface FaceScene {
  reduced: boolean;
  pointer: { x: number; y: number } | null;
}

export interface LiveFace {
  svg: SVGSVGElement;
  /**
   * `ease(rate)` is how far a value moves toward its target this frame, for a per-frame `rate`.
   * `box` is the face's rectangle, read only while the pointer is followed.
   */
  frame(t: number, ease: (rate: number) => number, scene: FaceScene, box: DOMRect | null): void;
}

/** One for each window that draws faces: a window's frames stop when it is covered. */
interface FaceLoop {
  view: Window;
  faces: Set<LiveFace>;
  frameId: number;
  last: number;
  pointer: { x: number; y: number; at: number } | null;
  media: MediaQueryList;
  onPointer: (event: PointerEvent) => void;
}

const loops = new Map<Window, FaceLoop>();

const snap = () => 1;
const hold = () => 0;

function scene({ pointer, media }: FaceLoop, t: number): FaceScene {
  const recent = pointer && t - pointer.at <= FACE_POINTER_MS ? pointer : null;
  return { reduced: media.matches, pointer: recent };
}

function tick(loop: FaceLoop, t: number) {
  // Asked first, so a face that throws cannot stop the loop the others share.
  loop.frameId = loop.view.requestAnimationFrame((next) => tick(loop, next));
  const now = scene(loop, t);
  const frames = now.reduced ? 60 : Math.min(30, (t - (loop.last || t)) / 16.7);
  loop.last = t;
  const ease = (rate: number) => 1 - (1 - rate) ** frames;
  // Every rectangle is read before any face writes, so a frame lays out once.
  const live = [...loop.faces];
  const follows = now.pointer && !now.reduced;
  const boxes = follows ? live.map((face) => face.svg.getBoundingClientRect()) : null;
  live.forEach((face, i) => {
    face.frame(t, ease, now, boxes?.[i] ?? null);
  });
}

function startLoop(view: Window): FaceLoop {
  const loop: FaceLoop = {
    view,
    faces: new Set(),
    frameId: 0,
    last: 0,
    pointer: null,
    media: view.matchMedia("(prefers-reduced-motion: reduce)"),
    onPointer: (event) => {
      // A finger scrolling the page is not something to look at.
      if (event.pointerType === "touch") return;
      loop.pointer = { x: event.clientX, y: event.clientY, at: view.performance.now() };
    },
  };
  view.addEventListener("pointermove", loop.onPointer, { passive: true });
  loop.frameId = view.requestAnimationFrame((t) => tick(loop, t));
  loops.set(view, loop);
  return loop;
}

/**
 * Animates a face on the one frame loop all live faces of its window share, drawing it at once in the still's
 * pose (in its target pose under reduced motion); the loop runs only while a face is live.
 * Returns the call that takes the face off.
 */
export function addLiveFace(face: LiveFace): () => void {
  const view = face.svg.ownerDocument.defaultView ?? window;
  const loop = loops.get(view) ?? startLoop(view);
  loop.faces.add(face);
  const t = view.performance.now();
  const now = scene(loop, t);
  face.frame(t, now.reduced ? snap : hold, now, null);
  return () => {
    if (!loop.faces.delete(face) || loop.faces.size > 0) return;
    view.cancelAnimationFrame(loop.frameId);
    view.removeEventListener("pointermove", loop.onPointer);
    loops.delete(view);
  };
}
