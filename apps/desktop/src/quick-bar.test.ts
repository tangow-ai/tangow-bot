import type { Rectangle } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { QuickBarWindow } from "./quick-bar.js";
import { QUICK_BAR_MIN_HEIGHT, QuickBar, quickBarBounds } from "./quick-bar.js";

const laptop: Rectangle = { x: 0, y: 25, width: 1512, height: 920 };
const external: Rectangle = { x: 1512, y: -200, width: 2560, height: 1415 };

function fakeWindow() {
  let bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  let visible = false;
  let destroyed = false;
  return {
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    getBounds: () => bounds,
    setBounds: (next: Rectangle) => {
      bounds = next;
    },
    show: vi.fn(() => {
      visible = true;
    }),
    focus: vi.fn(),
    hide: vi.fn(() => {
      visible = false;
    }),
    destroy: () => {
      destroyed = true;
    },
  } satisfies QuickBarWindow;
}

describe("quickBarBounds", () => {
  it("centres the bar on the work area with its top at 22 %", () => {
    expect(quickBarBounds(laptop, 200)).toEqual({ x: 376, y: 227, width: 760, height: 200 });
    expect(quickBarBounds(external, 200)).toEqual({ x: 2412, y: 111, width: 760, height: 200 });
  });

  it("never goes shorter than the closed bar or past the work area's bottom", () => {
    expect(quickBarBounds(laptop, 10).height).toBe(QUICK_BAR_MIN_HEIGHT);
    expect(quickBarBounds(laptop, 5000).height).toBe(25 + 920 - 227);
  });
});

describe("QuickBar", () => {
  it("opens on the display under the pointer, then a second press hides it", () => {
    const win = fakeWindow();
    const create = vi.fn(() => win);
    const bar = new QuickBar(create, () => laptop);

    bar.toggle();
    expect(win.isVisible()).toBe(true);
    expect(win.focus).toHaveBeenCalledOnce();
    expect(win.getBounds()).toEqual(quickBarBounds(laptop, QUICK_BAR_MIN_HEIGHT));

    bar.toggle();
    expect(win.isVisible()).toBe(false);
    bar.toggle();
    expect(win.isVisible()).toBe(true);
    // Hidden, not closed: the same window, and its page's draft, come back.
    expect(create).toHaveBeenCalledOnce();
  });

  it("grows down from a fixed top, and keeps its height for the next opening", () => {
    const win = fakeWindow();
    let workArea = laptop;
    const bar = new QuickBar(
      () => win,
      () => workArea,
    );
    bar.toggle();

    bar.resize(420.4);
    expect(win.getBounds()).toEqual({ x: 376, y: 227, width: 760, height: 421 });
    bar.resize(Number.NaN);
    expect(win.getBounds().height).toBe(421);

    bar.hide();
    workArea = external;
    bar.toggle();
    expect(win.getBounds()).toEqual(quickBarBounds(external, 421));
  });

  it("makes a new window after it was destroyed", () => {
    const first = fakeWindow();
    const second = fakeWindow();
    const create = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const bar = new QuickBar(create, () => laptop);
    bar.toggle();
    bar.destroy();
    expect(bar.window).toBeNull();

    bar.toggle();
    expect(bar.window).toBe(second);
    expect(second.isVisible()).toBe(true);
  });

  it("reopens where it was dragged on that display, and at its default spot on another", () => {
    const win = fakeWindow();
    let under = laptop;
    const bar = new QuickBar(
      () => win,
      () => under,
    );

    bar.toggle();
    win.setBounds({ ...win.getBounds(), x: 100, y: 600 });
    bar.moved();
    bar.toggle();
    bar.toggle();
    expect(win.getBounds()).toEqual({ x: 100, y: 600, width: 760, height: QUICK_BAR_MIN_HEIGHT });

    bar.toggle();
    under = external;
    bar.toggle();
    expect(win.getBounds()).toEqual(quickBarBounds(external, QUICK_BAR_MIN_HEIGHT));
  });
});
