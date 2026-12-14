// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { keyboardHeld, railHotkey } from "./rail-hotkeys";

function key(init: KeyboardEventInit) {
  return new KeyboardEvent("keydown", init);
}

describe("railHotkey", () => {
  it("reads ⌘J, ⌘1, ⌘2 and ⌃⌘S on Apple", () => {
    expect(railHotkey(key({ metaKey: true, key: "j", code: "KeyJ" }), true)).toBe("primary");
    expect(railHotkey(key({ metaKey: true, key: "1", code: "Digit1" }), true)).toBe("home");
    expect(railHotkey(key({ metaKey: true, key: "2", code: "Digit2" }), true)).toBe("your-turn");
    // AZERTY types '"' for 3: the key's place still opens the Library.
    expect(railHotkey(key({ metaKey: true, key: '"', code: "Digit3" }), true)).toBe("library");
    expect(railHotkey(key({ metaKey: true, ctrlKey: true, key: "s", code: "KeyS" }), true)).toBe(
      "toggle-column",
    );
  });

  it("reads Ctrl and Ctrl+Shift+S elsewhere", () => {
    expect(railHotkey(key({ ctrlKey: true, key: "j", code: "KeyJ" }), false)).toBe("primary");
    expect(railHotkey(key({ ctrlKey: true, key: "1", code: "Digit1" }), false)).toBe("home");
    expect(railHotkey(key({ ctrlKey: true, shiftKey: true, key: "S", code: "KeyS" }), false)).toBe(
      "toggle-column",
    );
    expect(railHotkey(key({ metaKey: true, key: "1", code: "Digit1" }), false)).toBeNull();
  });

  it("goes Home on AZERTY, where ⌘1 types &", () => {
    expect(railHotkey(key({ metaKey: true, key: "&", code: "Digit1" }), true)).toBe("home");
  });

  it("reads a letter by its place when the layout is not Latin", () => {
    expect(railHotkey(key({ metaKey: true, key: "о", code: "KeyJ" }), true)).toBe("primary");
  });

  it("ignores a held key, a composing one, and other shortcuts", () => {
    expect(railHotkey(key({ metaKey: true, key: "1", code: "Digit1", repeat: true }), true)).toBe(
      null,
    );
    expect(
      railHotkey(key({ metaKey: true, key: "1", code: "Digit1", isComposing: true }), true),
    ).toBeNull();
    expect(railHotkey(key({ key: "1", code: "Digit1" }), true)).toBeNull();
    expect(railHotkey(key({ metaKey: true, key: "s", code: "KeyS" }), true)).toBeNull();
    expect(railHotkey(key({ metaKey: true, key: "k", code: "KeyK" }), true)).toBeNull();
    expect(railHotkey(key({ metaKey: true, shiftKey: true, key: "1", code: "Digit1" }), true)).toBe(
      null,
    );
  });
});

describe("keyboardHeld", () => {
  function inside(role: string) {
    const holder = document.createElement("div");
    holder.setAttribute("role", role);
    const button = document.createElement("button");
    holder.append(button);
    return button;
  }

  it("leaves the keyboard to a dialog, a confirmation, a menu or a select's list", () => {
    for (const role of ["dialog", "alertdialog", "menu", "listbox"]) {
      expect(keyboardHeld(inside(role))).toBe(true);
    }
  });

  it("lets the rail have it from the page and from a text field", () => {
    expect(keyboardHeld(null)).toBe(false);
    expect(keyboardHeld(document.createElement("textarea"))).toBe(false);
  });
});
