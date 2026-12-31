import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { tellPageWhenHidden, tellPageWhenMachineLeaves } from "./window-hidden.js";

function fakeWindow(visible: boolean) {
  const send = vi.fn();
  const win = Object.assign(new EventEmitter(), {
    isVisible: () => visible,
    webContents: { send },
  });
  tellPageWhenHidden(win);
  return { win, send };
}

describe("tellPageWhenHidden", () => {
  it("stays silent when another app only covers the window", () => {
    const { win, send } = fakeWindow(true);
    win.emit("hide");
    expect(send).not.toHaveBeenCalled();
  });

  it("tells the page, with no payload, once the window is hidden", () => {
    const { win, send } = fakeWindow(false);
    win.emit("hide");
    expect(send).toHaveBeenCalledExactlyOnceWith("desktop.window.hidden");
  });

  it("tells the page on minimize, even where a minimized window still counts as visible", () => {
    const { win, send } = fakeWindow(true);
    win.emit("minimize");
    expect(send).toHaveBeenCalledExactlyOnceWith("desktop.window.hidden");
  });
});

describe("tellPageWhenMachineLeaves", () => {
  it.each(["lock-screen", "suspend", "user-did-resign-active"])(
    "tells the page of a window opened later, on %s",
    (event) => {
      const power = new EventEmitter();
      const send = vi.fn();
      let win: { webContents: { send: typeof send } } | null = null;
      tellPageWhenMachineLeaves(power, () => win);
      win = { webContents: { send } };
      power.emit(event);
      expect(send).toHaveBeenCalledExactlyOnceWith("desktop.window.hidden");
    },
  );
});
