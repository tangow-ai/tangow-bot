import { EventEmitter } from "node:events";
import type { Rectangle } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { VoicePillWindow } from "./voice-pill.js";
import { closePillWithPage, VOICE_PILL_MAX_WIDTH, VoicePill } from "./voice-pill.js";

const laptop = { id: 1, workArea: { x: 0, y: 25, width: 1512, height: 920 } };
const external = { id: 2, workArea: { x: 1512, y: -200, width: 2560, height: 1415 } };
const topCentre = { x: 540, y: 25, width: VOICE_PILL_MAX_WIDTH, height: 56 };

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
  const pill = new VoicePill({
    behindAnotherApp: () => desktop.behind,
    displays: () => desktop.displays,
    appDisplay: () => desktop.app,
    displayOf: ({ x }) => (x >= external.workArea.x ? external : laptop),
  });
  const open = () => {
    const win = fakeWindow();
    expect(pill.admits("about:blank", pill.nextName())).toBe(true);
    pill.adopt(win);
    return win;
  };
  const drag = (x: number, y: number) => {
    pill.window!.setBounds({ ...pill.window!.getBounds(), x, y });
    pill.moved();
  };
  return { pill, desktop, open, drag, win: open() };
}

describe("VoicePill", () => {
  it("shows only while another app is in front", () => {
    const { pill, desktop, win } = openPill();
    expect(win.isVisible()).toBe(true);
    desktop.behind = false;
    pill.update();
    expect(win.isVisible()).toBe(false);
    desktop.behind = true;
    pill.update();
    expect(win.isVisible()).toBe(true);
  });

  it("starts at the top centre of Tangow's display, and grows around its middle", () => {
    const { pill, desktop, open, win } = openPill();
    expect(win.getBounds()).toEqual(topCentre);
    pill.resize(200);
    pill.moved();
    expect(win.getBounds()).toEqual({ ...topCentre, x: 656, width: 200 });
    desktop.app = external;
    expect(open().getBounds()).toEqual({ ...topCentre, x: 2576, y: -200 });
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

  it.each(["render-process-gone", "destroyed"])("closes it on %s", (event) => {
    const { webContents, close } = pageOpened();
    webContents.emit(event);
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes it when the page reloads, but not when the app changes its own address", () => {
    const { webContents, close } = pageOpened();
    webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    webContents.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
    expect(close).not.toHaveBeenCalled();
    webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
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
