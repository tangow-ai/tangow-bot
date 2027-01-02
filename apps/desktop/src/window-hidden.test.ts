import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { tellPageWhenMachineLeaves } from "./window-hidden.js";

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
