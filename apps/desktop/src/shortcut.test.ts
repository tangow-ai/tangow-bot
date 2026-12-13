import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopShortcut, isShortcut, readShortcut, writeShortcut } from "./shortcut.js";

function registry(taken: string[] = []) {
  const held = new Set<string>();
  return {
    held,
    register: vi.fn((accelerator: string, _callback: () => void) => {
      if (taken.includes(accelerator) || held.has(accelerator)) return false;
      held.add(accelerator);
      return true;
    }),
    unregister: vi.fn((accelerator: string) => held.delete(accelerator)),
  };
}

describe("isShortcut", () => {
  it("takes a key behind a modifier other than Shift or a lone ⌘, in macOS order", () => {
    expect(isShortcut("Alt+Space")).toBe(true);
    expect(isShortcut("Control+Alt+Shift+Command+K")).toBe(true);
    expect(isShortcut("Control+Command+F12")).toBe(true);
    expect(isShortcut("Space")).toBe(false);
    expect(isShortcut("Shift+K")).toBe(false);
    expect(isShortcut("Command+V")).toBe(false);
    expect(isShortcut("Shift+Command+K")).toBe(true);
    expect(isShortcut("Command+Alt+K")).toBe(false);
    expect(isShortcut("Alt+Alt+K")).toBe(false);
    expect(isShortcut("Alt+k")).toBe(false);
    expect(isShortcut("Alt+MediaPlayPause")).toBe(false);
    expect(isShortcut(42)).toBe(false);
  });
});

describe("shortcut file", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("defaults to ⌥Space, keeps a choice and an off switch, and ignores a bad file", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tangow-shortcut-"));
    expect(await readShortcut(dir)).toBe("Alt+Space");
    await writeShortcut(dir, "Alt+K");
    expect(await readShortcut(dir)).toBe("Alt+K");
    await writeShortcut(dir, null);
    expect(await readShortcut(dir)).toBeNull();
    await writeFile(path.join(dir, "shortcut.json"), '{"accelerator":"K"}');
    expect(await readShortcut(dir)).toBe("Alt+Space");
  });
});

describe("DesktopShortcut", () => {
  it("moves to a free combination and releases the old one", async () => {
    const keys = registry();
    const save = vi.fn(async () => undefined);
    const shortcut = new DesktopShortcut(keys, () => undefined, save);
    shortcut.start("Alt+Space");

    expect(await shortcut.set("Alt+K")).toEqual({ accelerator: "Alt+K", active: true });
    expect([...keys.held]).toEqual(["Alt+K"]);
    expect(save).toHaveBeenCalledWith("Alt+K");

    expect(await shortcut.set(null)).toEqual({ accelerator: null, active: false });
    expect([...keys.held]).toEqual([]);
  });

  it("keeps the old combination when another app holds the new one", async () => {
    const keys = registry(["Control+Space"]);
    const save = vi.fn(async () => undefined);
    const shortcut = new DesktopShortcut(keys, () => undefined, save);
    shortcut.start("Alt+Space");

    expect(await shortcut.set("Control+Space")).toEqual({
      accelerator: "Alt+Space",
      active: true,
      taken: true,
    });
    expect([...keys.held]).toEqual(["Alt+Space"]);
    expect(save).not.toHaveBeenCalled();
  });

  it("stays chosen but inactive when taken at launch, and can be claimed later", async () => {
    const taken = ["Alt+Space"];
    const keys = registry(taken);
    const shortcut = new DesktopShortcut(
      keys,
      () => undefined,
      async () => undefined,
    );
    shortcut.start("Alt+Space");
    expect(shortcut.state()).toEqual({ accelerator: "Alt+Space", active: false });

    taken.length = 0;
    expect(await shortcut.set("Alt+Space")).toEqual({ accelerator: "Alt+Space", active: true });
  });

  it("releases the new combination when saving fails", async () => {
    const keys = registry();
    const shortcut = new DesktopShortcut(
      keys,
      () => undefined,
      async () => {
        throw new Error("disk full");
      },
    );
    shortcut.start("Alt+Space");

    await expect(shortcut.set("Alt+K")).rejects.toThrow("disk full");
    expect(shortcut.state()).toEqual({ accelerator: "Alt+Space", active: true });
    expect([...keys.held]).toEqual(["Alt+Space"]);
  });

  it("calls back on a press and unregisters on stop", () => {
    const keys = registry();
    const pressed = vi.fn();
    const shortcut = new DesktopShortcut(keys, pressed, async () => undefined);
    shortcut.start("Alt+Space");
    keys.register.mock.calls[0]?.[1]();
    expect(pressed).toHaveBeenCalledOnce();

    shortcut.stop();
    expect([...keys.held]).toEqual([]);
  });
});
