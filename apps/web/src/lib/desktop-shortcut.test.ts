import { describe, expect, it } from "vitest";
import { shortcutFromKeyPress, shortcutLabel } from "./desktop-shortcut";

const press = (
  code: string,
  modifiers: Partial<Record<"ctrl" | "alt" | "shift" | "meta", true>>,
) => ({
  code,
  ctrlKey: modifiers.ctrl ?? false,
  altKey: modifiers.alt ?? false,
  shiftKey: modifiers.shift ?? false,
  metaKey: modifiers.meta ?? false,
});

describe("shortcutFromKeyPress", () => {
  it("records the physical key behind its modifiers, in macOS order", () => {
    expect(shortcutFromKeyPress(press("Space", { alt: true }))).toBe("Alt+Space");
    // ⌥K types "˚" on a Mac: the code, not the character, names the key.
    expect(shortcutFromKeyPress(press("KeyK", { meta: true, shift: true, ctrl: true }))).toBe(
      "Control+Shift+Command+K",
    );
    expect(shortcutFromKeyPress(press("Digit1", { meta: true, ctrl: true }))).toBe(
      "Control+Command+1",
    );
  });

  it("ignores lone modifiers, Shift alone and keys a shortcut cannot use", () => {
    expect(shortcutFromKeyPress(press("AltLeft", { alt: true }))).toBeNull();
    expect(shortcutFromKeyPress(press("KeyK", { shift: true }))).toBeNull();
    // ⌘V belongs to every app's paste.
    expect(shortcutFromKeyPress(press("KeyV", { meta: true }))).toBeNull();
    expect(shortcutFromKeyPress(press("KeyK", {}))).toBeNull();
    expect(shortcutFromKeyPress(press("Backquote", { meta: true }))).toBeNull();
  });
});

describe("shortcutLabel", () => {
  it("writes an accelerator the way a Mac shows it", () => {
    expect(shortcutLabel("Alt+Space")).toBe("⌥Space");
    expect(shortcutLabel("Control+Shift+Command+Up")).toBe("⌃⇧⌘↑");
  });
});
