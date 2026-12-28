// @vitest-environment jsdom
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpacePager } from "./space-pager";
import { createNearPage } from "./use-page-swipe";

const PAGES = ["home", "work", "all"];
const near = createNearPage();
let settled: string[];
let root: Root;
let pager: HTMLElement;

function Column() {
  const [active, setActive] = useState("home");
  return (
    <SpacePager
      pages={PAGES}
      activeId={active}
      near={near}
      onSettle={(id) => {
        settled.push(id);
        setActive(id);
      }}
    >
      {(id) => <p>{id}</p>}
    </SpacePager>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  // jsdom lays nothing out and captures no pointer.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(272);
  HTMLElement.prototype.setPointerCapture = () => {};
  settled = [];
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  act(() => root.render(<Column />));
  pager = container.querySelector<HTMLElement>("[data-testid=space-pager]")!;
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** Returns false when the pager kept the event from the browser. */
function fire(event: Event) {
  Object.defineProperty(event, "timeStamp", { value: performance.now() });
  let left = true;
  act(() => {
    left = pager.dispatchEvent(event);
  });
  return left;
}

/** One wheel event per frame; returns how many the browser was left to scroll with. */
function wheel(moves: [x: number, y: number][], init: WheelEventInit = {}) {
  return moves.filter(([deltaX, deltaY]) => {
    wait(16);
    return fire(
      new WheelEvent("wheel", { deltaX, deltaY, bubbles: true, cancelable: true, ...init }),
    );
  }).length;
}

const steady = (count: number, x: number, y: number) =>
  Array.from({ length: count }, (): [number, number] => [x, y]);

/** A flick as a trackpad sends it: a quick push, then a second of momentum. */
const flick = (way: 1 | -1) =>
  Array.from({ length: 60 }, (_, i): [number, number] => [
    way * (i < 5 ? 12 * (i + 1) : Math.round(60 * 0.93 ** (i - 5))),
    0,
  ]);

function touch(type: string, clientX: number, clientY: number) {
  fire(
    new PointerEvent(type, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true,
      clientX,
      clientY,
    }),
  );
}

/** A finger that goes from the middle by `x` and `y`, over 160 ms. */
function drag(x: number, y: number, end = "pointerup", hold = 0) {
  touch("pointerdown", 136, 300);
  wait(hold);
  for (let step = 1; step <= 10; step++) {
    wait(16);
    touch("pointermove", 136 + (x * step) / 10, 300 + (y * step) / 10);
  }
  touch(end, 136 + x, 300 + y);
  wait(1000);
}

it("moves one page per flick, whatever its momentum, and loops both ways", () => {
  for (const way of [1, 1, 1, -1] as const) {
    wheel(flick(way));
    wait(1000);
  }
  expect(settled).toEqual(["work", "all", "home", "all"]);
});

it("brings the page back after a short drag", () => {
  wheel(steady(10, 4, 0));
  wait(1000);
  expect(settled).toEqual([]);
});

it("leaves a slanted scroll and a pinch to the browser", () => {
  expect(wheel(steady(20, 5, 12))).toBe(20);
  wait(1000);
  expect(wheel(steady(20, 30, 0), { ctrlKey: true })).toBe(20);
  wait(1000);
  expect(settled).toEqual([]);
});

it("lets the list scroll right after a swipe, before its momentum has died out", () => {
  wheel(flick(1).slice(0, 25));
  wait(60);
  expect(wheel(steady(30, 0, 12))).toBeGreaterThanOrEqual(28);
  wait(1000);
  expect(settled).toEqual(["work"]);
});

it("follows a finger sideways, and gives way to a scroll or a cancelled touch", () => {
  drag(-120, 10);
  expect(settled).toEqual(["work"]);
  drag(-60, 120);
  drag(-120, 10, "pointercancel");
  expect(settled).toEqual(["work"]);
});

it("ignores a finger that held long enough to open a row's menu", () => {
  drag(-120, 0, "pointerup", 600);
  expect(settled).toEqual([]);
});
