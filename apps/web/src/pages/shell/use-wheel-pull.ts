import type { RefObject } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";

/** How far the fingers pull, in page widths, before a page gives way to the next. */
const GIVE_WAY = 0.8;
/** The page moves this share of the fingers' travel at first, then less and less. */
const LOOSENESS = 0.55;
/** Without a wheel event for this long, the fingers have let go. */
const RELEASE_MS = 120;
/** Slower than this (px per ms) is the end of the momentum: it does not hold the page back. */
const CREEP = 0.1;
/** Once a page gave way, the trackpad's momentum may stutter: only a longer pause ends it. */
const MOMENTUM_GAP_MS = 250;
/** A critically damped spring, per ms: half of the way in 0.12 s, at rest in about 0.5 s. */
const SPRING = 0.014;

type Pull = {
  pages: string[];
  activeId: string;
  onSwipe: (id: string) => void;
  onSettle: (id: string) => void;
};

/**
 * Sideways wheel input on a row of pages. The page resists the fingers; pulled far enough it
 * gives way and glides to the next one, else it springs back. One swipe moves one page: its
 * momentum, which a browser does not tell apart from fingers, is ignored until a new push.
 * Returns whether a pull is running.
 */
export function useWheelPull(
  ref: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  props: Pull,
): RefObject<boolean> {
  const pulling = useRef(false);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    const pager = ref.current;
    if (!pager || !enabled) return;
    let axis: "x" | "y" | null = null;
    let sumX = 0;
    let sumY = 0;
    let lastEvent = Number.NEGATIVE_INFINITY;
    let from = 0;
    // The fingers' travel, in px. The page shows less of it.
    let pull = 0;
    let gliding = false;
    let spent = false;
    let spentToward = 0;
    let slowest = Number.POSITIVE_INFINITY;
    let releaseTimer = 0;
    let frame = 0;

    const resisted = () => {
      const width = pager.clientWidth || 1;
      return Math.sign(pull) * width * (1 - 1 / ((Math.abs(pull) * LOOSENESS) / width + 1));
    };
    const draw = (offset: number) => {
      const hasNext = latest.current.pages[from + Math.sign(offset)] !== undefined;
      pager.scrollLeft = from * pager.clientWidth + (hasNext ? offset : 0);
      // Past the first or last page nothing can scroll: the page itself gives a little.
      const page = pager.children[from]?.firstElementChild;
      if (page instanceof HTMLElement) {
        page.style.transform = hasNext || !offset ? "" : `translateX(${-offset}px)`;
      }
    };
    const spring = (start: number, end: number, step: (at: number) => void, done: () => void) => {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const startedAt = performance.now();
      const tick = (now: number) => {
        const t = Math.max(0, now - startedAt) * SPRING;
        const left = (start - end) * (1 + t) * Math.exp(-t);
        if (reduced || Math.abs(left) < 0.5) return done();
        step(end + left);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    const rest = (page: number) => {
      pull = 0;
      draw(0);
      pager.scrollLeft = page * pager.clientWidth;
      pager.style.scrollSnapType = "";
      pulling.current = false;
      gliding = false;
      const { pages, activeId, onSettle } = latest.current;
      onSettle(pages[page] ?? activeId);
    };
    const release = () => {
      const start = pull;
      spring(
        start,
        0,
        (at) => {
          pull = at;
          draw(resisted());
        },
        () => rest(from),
      );
    };

    const onWheel = (event: WheelEvent) => {
      // A pinch arrives as a wheel with Ctrl held.
      if (event.ctrlKey) return;
      const gap = event.timeStamp - lastEvent;
      lastEvent = event.timeStamp;
      if (gap > (spent ? MOMENTUM_GAP_MS : RELEASE_MS)) {
        axis = null;
        sumX = 0;
        sumY = 0;
        spent = false;
      }
      sumX += event.deltaX;
      sumY += event.deltaY;
      // The first few pixels decide: a scroll that leans sideways stays a scroll.
      if (!axis && Math.hypot(sumX, sumY) >= 8) {
        axis = Math.abs(sumX) > Math.abs(sumY) * 1.5 ? "x" : "y";
      }
      if (axis === "y") return;
      // Browsers only let a whole scroll be taken over from its first event.
      if (event.cancelable && (axis === "x" || Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
        event.preventDefault();
      }
      if (axis !== "x") return;
      // Per ms, as a busy page receives several events merged into one.
      const speed = event.deltaX / Math.min(Math.max(gap, 8), RELEASE_MS);
      if (spent) {
        // Momentum only slows down: speeding up again, or turning back, is a new push.
        const onward = speed * spentToward;
        const pushed = onward > slowest * 2 + 0.5 || onward < -0.5;
        slowest = Math.min(slowest, Math.max(onward, 0));
        if (gliding || !pushed) return;
        spent = false;
      }
      if (gliding || Math.abs(speed) < CREEP) return;
      cancelAnimationFrame(frame);
      window.clearTimeout(releaseTimer);
      const { pages, activeId, onSwipe } = latest.current;
      if (!pulling.current) {
        pulling.current = true;
        from = Math.max(0, pages.indexOf(activeId));
        pager.style.scrollSnapType = "none";
        onSwipe(activeId);
      }
      const limit = pager.clientWidth * GIVE_WAY;
      pull = Math.max(-limit, Math.min(limit, pull + event.deltaX));
      draw(resisted());
      if (Math.abs(pull) < limit) {
        releaseTimer = window.setTimeout(release, RELEASE_MS);
        return;
      }
      spent = true;
      spentToward = Math.sign(pull);
      slowest = Number.POSITIVE_INFINITY;
      const next = from + spentToward;
      if (pages[next] === undefined) return release();
      gliding = true;
      spring(resisted(), spentToward * pager.clientWidth, draw, () => rest(next));
    };

    // React listens passively, which could not keep the browser from scrolling too.
    pager.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      pager.removeEventListener("wheel", onWheel);
      cancelAnimationFrame(frame);
      window.clearTimeout(releaseTimer);
    };
  }, [ref, enabled]);
  return pulling;
}
