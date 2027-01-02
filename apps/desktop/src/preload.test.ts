import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { TangowDesktop, TangowSetup } from "@tangow/contracts";
import { describe, expect, it, vi } from "vitest";

function runPreload(
  file: string,
  ipc: { invoke?: unknown; on?: unknown; off?: unknown } = {},
  platform = "linux",
) {
  const invoke =
    (ipc.invoke as ReturnType<typeof vi.fn>) ?? vi.fn(async (channel: string) => ({ channel }));
  const on = (ipc.on as ReturnType<typeof vi.fn>) ?? vi.fn();
  const off = (ipc.off as ReturnType<typeof vi.fn>) ?? vi.fn();
  const exposeInMainWorld = vi.fn();
  const source = readFileSync(path.join(import.meta.dirname, file), "utf8");

  vm.runInNewContext(source, {
    process: { platform },
    require(moduleName: string) {
      if (moduleName !== "electron") throw new Error(`Unexpected preload import: ${moduleName}`);
      return { contextBridge: { exposeInMainWorld }, ipcRenderer: { invoke, on, off } };
    },
  });

  return { invoke, on, off, exposeInMainWorld };
}

describe("desktop preload bridge", () => {
  it("exposes the scoped desktop bridges", async () => {
    const { invoke, exposeInMainWorld } = runPreload("preload.cjs");

    expect(exposeInMainWorld).toHaveBeenCalledTimes(1);
    const [globalName, bridge] = exposeInMainWorld.mock.calls[0] as [string, TangowDesktop];
    expect(globalName).toBe("tangowDesktop");
    expect(bridge.platform).toBe("linux");
    expect(Object.keys(bridge).sort()).toEqual([
      "oauth",
      "pageHead",
      "platform",
      "update",
      "window",
    ]);
    expect(Object.keys(bridge.window).sort()).toEqual([
      "close",
      "minimize",
      "onHidden",
      "state",
      "toggleMaximize",
    ]);
    expect(Object.keys(bridge.update).sort()).toEqual(["check", "download", "install", "state"]);
    expect(Object.keys(bridge.pageHead ?? {}).sort()).toEqual(["cancel", "read"]);

    await bridge.oauth.open?.("https://provider.example.com/authorize");
    await bridge.oauth.cancel?.("https://provider.example.com/authorize");
    await bridge.pageHead?.read("https://news.example.com/a", "page-head-1");
    await bridge.pageHead?.cancel?.("page-head-1");
    await bridge.window.close();
    await bridge.window.minimize();
    await bridge.window.toggleMaximize();
    await bridge.window.state();
    await bridge.update.state();
    await bridge.update.check();
    await bridge.update.download();
    await bridge.update.install();
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      "desktop.oauth.open",
      "desktop.oauth.cancel",
      "desktop.pageHead.read",
      "desktop.pageHead.cancel",
      "desktop.window.close",
      "desktop.window.minimize",
      "desktop.window.toggleMaximize",
      "desktop.window.state",
      "desktop.update.state",
      "desktop.update.check",
      "desktop.update.download",
      "desktop.update.install",
    ]);
    expect(invoke).toHaveBeenCalledWith(
      "desktop.pageHead.read",
      "https://news.example.com/a",
      "page-head-1",
    );
    expect(invoke).toHaveBeenCalledWith("desktop.pageHead.cancel", "page-head-1");
  });

  it("forwards captured codes without leaking the IPC event to the renderer", () => {
    const listeners: Array<(event: unknown, callback: unknown) => void> = [];
    const on = vi.fn((_channel: string, handler: (event: unknown, callback: unknown) => void) => {
      listeners.push(handler);
    });
    const off = vi.fn(() => "ipcRenderer");
    const { exposeInMainWorld } = runPreload("preload.cjs", { on, off });

    const [, bridge] = exposeInMainWorld.mock.calls[0] as [string, TangowDesktop];
    const received: unknown[] = [];
    const unsubscribe = bridge.oauth.onCallback((callback) => received.push(callback));

    expect(on).toHaveBeenCalledWith("desktop.oauth.callback", expect.any(Function));
    listeners[0]?.({ sender: "ipc-event" }, { code: "ac_123", state: "verifier_456" });
    expect(received).toEqual([{ code: "ac_123", state: "verifier_456" }]);

    expect(unsubscribe()).toBeUndefined();
    expect(off).toHaveBeenCalledWith("desktop.oauth.callback", expect.any(Function));
  });
});

describe("window bridge", () => {
  it("tells the page its window was hidden, without the IPC event, until it stops listening", () => {
    const ipc = new EventEmitter();
    const { exposeInMainWorld } = runPreload("preload.cjs", {
      on: vi.fn(ipc.on.bind(ipc)),
      off: vi.fn(ipc.off.bind(ipc)),
    });
    const [, bridge] = exposeInMainWorld.mock.calls[0] as [string, TangowDesktop];
    const hidden = vi.fn();
    const unsubscribe = bridge.window.onHidden?.(hidden);

    ipc.emit("desktop.window.hidden", { sender: "ipc-event" });
    expect(hidden).toHaveBeenCalledExactlyOnceWith();
    expect(unsubscribe?.()).toBeUndefined();
    ipc.emit("desktop.window.hidden", { sender: "ipc-event" });
    expect(hidden).toHaveBeenCalledOnce();
  });
});

describe("macOS shortcut bridge", () => {
  it("reads, sets, and forwards the open-primary event without the IPC event", async () => {
    const listeners: Array<(event: unknown) => void> = [];
    const on = vi.fn((_channel: string, handler: (event: unknown) => void) => {
      listeners.push(handler);
    });
    const off = vi.fn(() => "ipcRenderer");
    const invoke = vi.fn(async (channel: string) => channel === "desktop.shortcut.takePending");
    const { exposeInMainWorld } = runPreload("preload.cjs", { invoke, on, off }, "darwin");
    const [, bridge] = exposeInMainWorld.mock.calls[0] as [string, TangowDesktop];

    await bridge.shortcut?.state();
    await bridge.shortcut?.set("Alt+K");
    await bridge.shortcut?.set(null);
    expect(invoke.mock.calls).toEqual([
      ["desktop.shortcut.state"],
      ["desktop.shortcut.set", "Alt+K"],
      ["desktop.shortcut.set", null],
    ]);

    // The press that opened the app reaches the page once it listens, then each later press.
    const opened = vi.fn();
    const unsubscribe = bridge.shortcut?.onOpenPrimary(opened);
    expect(invoke).toHaveBeenLastCalledWith("desktop.shortcut.takePending");
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    listeners[0]?.({ sender: "ipc-event" });
    expect(opened).toHaveBeenCalledTimes(2);
    expect(opened).toHaveBeenLastCalledWith();
    expect(unsubscribe?.()).toBeUndefined();
    expect(off).toHaveBeenCalledWith("desktop.shortcut.openPrimary", listeners[0]);

    await bridge.quickBar?.resize(240);
    await bridge.quickBar?.openInApp();
    expect(invoke.mock.calls.slice(-2)).toEqual([
      ["desktop.quickBar.resize", 240],
      ["desktop.quickBar.openInApp"],
    ]);
  });
});

describe("macOS microphone settings bridge", () => {
  it("sends nothing the page passes", async () => {
    const { invoke, exposeInMainWorld } = runPreload("preload.cjs", {}, "darwin");
    const [, bridge] = exposeInMainWorld.mock.calls[0] as [string, TangowDesktop];
    const open = bridge.openMicrophoneSettings as (...args: unknown[]) => Promise<void>;

    await open("https://attacker.example.com", { url: "file:///etc/hosts" });
    expect(invoke.mock.calls).toEqual([["desktop.microphoneSettings.open"]]);
  });
});

describe("setup preload bridge", () => {
  it("exposes only the first-run setup operations", async () => {
    const { invoke, exposeInMainWorld } = runPreload("setup-preload.cjs");

    expect(exposeInMainWorld).toHaveBeenCalledTimes(1);
    const [globalName, bridge] = exposeInMainWorld.mock.calls[0] as [string, TangowSetup];
    expect(globalName).toBe("tangowSetup");
    expect(bridge.platform).toBe("linux");
    expect(Object.keys(bridge).sort()).toEqual(["platform", "quit", "save", "state", "test"]);

    await bridge.state();
    await bridge.test("http://127.0.0.1:5173");
    await bridge.save({ serverUrl: "http://127.0.0.1:5173" });
    await bridge.quit();
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      "desktop.setup.state",
      "desktop.setup.test",
      "desktop.setup.save",
      "desktop.setup.quit",
    ]);
  });
});
