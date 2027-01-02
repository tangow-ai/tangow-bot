import { EventEmitter } from "node:events";
import type { Rectangle } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { VoicePillWindow } from "./voice-pill.js";
import {
  closePillWithPage,
  VOICE_PILL_MAX_WIDTH,
  VoicePill,
  voicePillWindowOptions,
} from "./voice-pill.js";

const laptop = { id: 1, workArea: { x: 0, y: 25, width: 1512, height: 920 } };
const external = { id: 2, workArea: { x: 1512, y: -200, width: 2560, height: 1415 } };
const topCentre = { x: 540, y: 30, width: VOICE_PILL_MAX_WIDTH, height: 56 };

function fakeWindow(moved = () => {}) {
  let bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  let visible = false;
  let destroyed = false;
  return {
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    getBounds: () => bounds,
    setBounds: (next: Rectangle) => {
      // As macOS does: it keeps the window under the menu bar, and tells before this returns.
      const adjusted = { ...next, y: Math.max(next.y, next.x < external.workArea.x ? 30 : -200) };
      const same = adjusted.x === bounds.x && adjusted.y === bounds.y;
      bounds = adjusted;
      if (!same) moved();
    },
    showInactive: () => {
      visible = true;
    },
    hide: () => {
      visible = false;
    },
    destroy: () => {
      destroyed = true;
    },
  } satisfies VoicePillWindow;
}

/** A voice is on, and another app is in front of a Tangow that stands on the laptop's display. */
function openPill() {
  const desktop = { behind: true, displays: [laptop, external], app: laptop };
  const told: boolean[] = [];
  const pill = new VoicePill({
    tellPage: (shown) => told.push(shown),
    behindAnotherApp: () => desktop.behind,
    displays: () => desktop.displays,
    appDisplay: () => desktop.app,
    displayOf: ({ x }) => (x >= external.workArea.x ? external : laptop),
  });
  const open = () => {
    const win = fakeWindow(() => pill.moved());
    expect(pill.admits("about:blank", pill.nextName())).toBe(true);
    pill.adopt(win);
    return win;
  };
  const drag = (x: number, y: number) => {
    pill.window!.setBounds({ ...pill.window!.getBounds(), x, y });
  };
  return { pill, desktop, told, open, drag, win: open() };
}

it("keeps nothing of the window the page describes but its contents", () => {
  const webContents = {};
  const asked = { webContents, minWidth: 900, minHeight: 700, opacity: 0.1, title: "System" };
  const options = voicePillWindowOptions(asked);
  expect(options.webContents).toBe(webContents);
  expect(options).toMatchObject({ width: VOICE_PILL_MAX_WIDTH, height: 56, resizable: false });
  for (const feature of ["minWidth", "minHeight", "opacity", "title"])
    expect(options).not.toHaveProperty(feature);
});

describe("VoicePill", () => {
  it("shows only while another app is in front, and tells its page", () => {
    const { pill, desktop, told, win } = openPill();
    expect(win.isVisible()).toBe(true);
    desktop.behind = false;
    pill.update();
    expect(win.isVisible()).toBe(false);
    desktop.behind = true;
    pill.update();
    pill.update();
    expect(win.isVisible()).toBe(true);
    expect(told).toEqual([true, false, true]);
  });

  it("starts at the top centre of Tangow's display, and grows around its middle", () => {
    const { pill, desktop, open, win } = openPill();
    expect(win.getBounds()).toEqual(topCentre);
    pill.resize(200);
    expect(win.getBounds()).toEqual({ ...topCentre, x: 656, width: 200 });
    desktop.app = external;
    expect(open().getBounds()).toEqual({ ...topCentre, x: 2576, y: -200 });
  });

  it("follows Tangow from one display to the other as long as nobody drags it", () => {
    const { desktop, open } = openPill();
    desktop.app = external;
    expect(open().getBounds()).toEqual({ ...topCentre, x: 2576, y: -200 });
    desktop.app = laptop;
    expect(open().getBounds()).toEqual(topCentre);
  });

  it("comes back where it was dropped, on that display, and elsewhere once it is gone", () => {
    const { desktop, open, drag } = openPill();
    drag(100, 600);
    drag(2000, 300);
    expect(open().getBounds()).toMatchObject({ x: 2000, y: 300 });
    desktop.displays = [laptop];
    expect(open().getBounds()).toMatchObject({ x: 100, y: 600 });
  });

  it("takes the top centre when the only display it was dropped on is gone", () => {
    const { desktop, open, drag } = openPill();
    drag(2000, 300);
    desktop.displays = [laptop];
    expect(open().getBounds()).toEqual(topCentre);
  });

  it("stays inside the display and its own limits, whatever width the page asks", () => {
    const { pill, drag, win } = openPill();
    pill.resize(100_000);
    expect(win.getBounds()).toEqual(topCentre);
    pill.resize(-5);
    expect(win.getBounds().width).toBe(96);
    drag(1500, 940);
    pill.resize(300);
    expect(win.getBounds()).toEqual({ x: 1212, y: 889, width: 300, height: 56 });
  });

  it("admits one blank window for each name, in the place of the last", () => {
    const { pill, open, win } = openPill();
    const name = pill.nextName();
    expect(pill.admits("https://tangow.example.com/app", name)).toBe(false);
    expect(pill.admits("about:blank", "guessed")).toBe(false);
    expect(win.isDestroyed()).toBe(false);
    const second = open();
    expect(win.isDestroyed()).toBe(true);
    expect(pill.window).toBe(second);
    expect(pill.admits("about:blank", name)).toBe(false);
  });

  it("refuses a width, and a name given before, once the voice is over", () => {
    const { pill } = openPill();
    const name = pill.nextName();
    pill.close();
    expect(pill.window).toBeNull();
    expect(pill.resize(200)).toBe(false);
    expect(pill.admits("about:blank", name)).toBe(false);
  });
});

describe("closePillWithPage", () => {
  function pageOpened(visible = false) {
    const webContents = new EventEmitter();
    const owner = Object.assign(new EventEmitter(), { isVisible: () => visible, webContents });
    const close = vi.fn();
    closePillWithPage(owner, close);
    return { owner, webContents, close };
  }

  it.each(["did-navigate", "render-process-gone", "destroyed"])("closes it on %s", (event) => {
    const { webContents, close } = pageOpened();
    webContents.emit(event);
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes it when an error page replaces the page, not when a frame in it fails", () => {
    const { webContents, close } = pageOpened();
    webContents.emit("did-fail-load", {}, -102, "", "", false);
    expect(close).not.toHaveBeenCalled();
    webContents.emit("did-fail-load", {}, -102, "", "", true);
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes it when Tangow is hidden, as it is to change server, not when it is only covered", () => {
    const hidden = pageOpened();
    hidden.owner.emit("hide");
    expect(hidden.close).toHaveBeenCalledOnce();
    const covered = pageOpened(true);
    covered.owner.emit("hide");
    expect(covered.close).not.toHaveBeenCalled();
    covered.owner.emit("minimize");
    expect(covered.close).toHaveBeenCalledOnce();
  });
});
