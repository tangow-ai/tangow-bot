import { EventEmitter } from "node:events";
import type { Rectangle } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoicePillWindow } from "./voice-pill.js";
import {
  closePillWithPage,
  VOICE_PILL_MAX_HEIGHT,
  VOICE_PILL_MAX_WIDTH,
  VoicePill,
  voicePillWindowOptions,
  windowHidden,
} from "./voice-pill.js";

const laptop = { id: 1, workArea: { x: 0, y: 25, width: 1512, height: 920 } };
const external = { id: 2, workArea: { x: 1512, y: -200, width: 2560, height: 1415 } };
const topCentre = { x: 520, y: 30, width: VOICE_PILL_MAX_WIDTH, height: 56 };

/** `refused`: macOS never puts it on the screen, whatever Electron says of it. */
function fakeWindow(moved = () => {}, refused = false) {
  const events = new EventEmitter();
  let bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  let visible = false;
  let destroyed = false;
  return {
    on: (event: string, listener: () => void) => events.on(event, listener),
    emit: (event: string) => events.emit(event),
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
      if (!refused) events.emit("show");
    },
    hide: () => {
      visible = false;
      events.emit("hide");
    },
    destroy: () => {
      destroyed = true;
      events.emit("closed");
    },
  } satisfies VoicePillWindow & { emit: unknown };
}

/** A voice is on, and another app is in front of a Tangow that stands on the laptop's display. */
function openPill(refused = false) {
  const desktop = { behind: true, hidden: false, displays: [laptop, external], app: laptop };
  const told: boolean[] = [];
  const voiceOn = vi.fn();
  const pauseVoice = vi.fn();
  const pill = new VoicePill({
    tellPage: (shown) => told.push(shown),
    behindAnotherApp: () => desktop.behind,
    windowHidden: () => desktop.hidden,
    voiceOn,
    pauseVoice,
    displays: () => desktop.displays,
    appDisplay: () => desktop.app,
    displayOf: ({ x }) => (x >= external.workArea.x ? external : laptop),
  });
  const open = () => {
    const win = fakeWindow(() => pill.moved(), refused);
    expect(pill.admits("about:blank", pill.nextName())).toBe(true);
    pill.adopt(win);
    return win;
  };
  const drag = (x: number, y: number) => {
    pill.window!.setBounds({ ...pill.window!.getBounds(), x, y });
  };
  return { pill, desktop, told, voiceOn, pauseVoice, open, drag, win: open() };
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

it.each([
  ["covered by another app, which Electron still counts as visible", true, false, false],
  ["minimized, even where Electron still counts it as visible", true, true, true],
  ["hidden", false, false, true],
])("knows a window %s", (_what, visible, minimized, hidden) => {
  const win = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
  };
  expect(windowHidden(win)).toBe(hidden);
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
    pill.resize(200, 56);
    expect(win.getBounds()).toEqual({ ...topCentre, x: 656, width: 200 });
    desktop.app = external;
    expect(open().getBounds()).toEqual({ ...topCentre, x: 2556, y: -200 });
  });

  it("follows Tangow from one display to the other as long as nobody drags it", () => {
    const { desktop, open } = openPill();
    desktop.app = external;
    expect(open().getBounds()).toEqual({ ...topCentre, x: 2556, y: -200 });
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

  it("stays inside the display and its own limits, whatever size the page asks", () => {
    const { pill, drag, win } = openPill();
    pill.resize(100_000, 100_000);
    expect(win.getBounds()).toEqual({ ...topCentre, height: VOICE_PILL_MAX_HEIGHT });
    pill.resize(-5, -5);
    expect(win.getBounds()).toMatchObject({ width: 96, height: 56 });
    drag(1500, 940);
    pill.resize(300, 56);
    expect(win.getBounds()).toEqual({ x: 1212, y: 889, width: 300, height: 56 });
  });

  it("opens a card upwards at the bottom of the display, then goes back where it was dropped", () => {
    const { pill, drag, win } = openPill();
    drag(100, 880);
    pill.resize(472, 232);
    expect(win.getBounds()).toMatchObject({ x: 100, y: 713, height: 232 });
    pill.resize(472, 56);
    expect(win.getBounds()).toMatchObject({ x: 100, y: 880, height: 56 });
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
    expect(pill.resize(200, 56)).toBe(false);
    expect(pill.admits("about:blank", name)).toBe(false);
  });
});

describe("no pill, no voice", () => {
  const halfAnHour = 30 * 60_000;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Tangow was in front until the person hid it: the app itself may still be the active one. */
  function hideTangow(refused = false) {
    const opened = openPill(refused);
    opened.desktop.behind = false;
    opened.pill.update();
    opened.desktop.hidden = true;
    opened.pill.update();
    return opened;
  }

  it("goes on with the pill while Tangow is hidden, and puts the pill away on the return", () => {
    const { pill, desktop, win, pauseVoice, voiceOn } = hideTangow();
    expect(win.isVisible()).toBe(true);
    vi.advanceTimersByTime(halfAnHour);
    expect(voiceOn.mock.calls).toEqual([[true]]);
    desktop.hidden = false;
    pill.update();
    vi.advanceTimersByTime(halfAnHour);
    expect(win.isVisible()).toBe(false);
    expect(pill.window).toBe(win);
    expect(pauseVoice).not.toHaveBeenCalled();
  });

  it("shows the pill again when macOS hid it along with the app", () => {
    const { pill, win, pauseVoice } = hideTangow();
    win.hide();
    expect(win.isVisible()).toBe(true);
    vi.advanceTimersByTime(halfAnHour);
    expect(pill.window).toBe(win);
    expect(pauseVoice).not.toHaveBeenCalled();
  });

  it("pauses when macOS does not put the pill on the screen", () => {
    const { pill, win, pauseVoice, voiceOn } = hideTangow(true);
    expect(win.isVisible()).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(pill.window).toBeNull();
    expect(pauseVoice).toHaveBeenCalledOnce();
    expect(voiceOn).toHaveBeenLastCalledWith(false);
  });

  it("pauses when the pill leaves the screen, not when it is only away for a moment", () => {
    const { pill, win, pauseVoice } = hideTangow();
    win.emit("hide");
    vi.advanceTimersByTime(1_000);
    win.emit("show");
    vi.advanceTimersByTime(10_000);
    expect(pauseVoice).not.toHaveBeenCalled();
    win.emit("hide");
    vi.advanceTimersByTime(2_000);
    expect(pill.window).toBeNull();
    expect(pauseVoice).toHaveBeenCalledOnce();
  });

  it("pauses at once when the pill is destroyed or there is none", () => {
    const { pill, win, pauseVoice } = hideTangow();
    win.destroy();
    expect(pauseVoice).toHaveBeenCalledOnce();
    pill.update();
    expect(pauseVoice).toHaveBeenCalledTimes(2);
  });

  it("does not let a hidden page keep a pill for ever, nor open another", () => {
    const { pill, win, pauseVoice } = hideTangow();
    vi.advanceTimersByTime(halfAnHour + 60_000);
    expect(win.isDestroyed()).toBe(true);
    expect(pauseVoice).toHaveBeenCalledOnce();
    expect(pill.admits("about:blank", pill.nextName())).toBe(false);
    expect(pauseVoice).toHaveBeenCalledTimes(2);
  });

  it("leaves the voice alone when the pill goes while Tangow is only covered", () => {
    const { win, pauseVoice } = openPill();
    win.destroy();
    expect(pauseVoice).not.toHaveBeenCalled();
  });
});

describe("closePillWithPage", () => {
  function pageOpened() {
    const webContents = new EventEmitter();
    const close = vi.fn();
    closePillWithPage({ webContents }, close);
    return { webContents, close };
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
});
