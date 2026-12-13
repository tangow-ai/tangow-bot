import { desktopBridge } from "./desktop";

/** Electron's modifier names in the order macOS writes them, with their symbols. */
const MODIFIERS = [
  ["Control", "ctrlKey", "⌃"],
  ["Alt", "altKey", "⌥"],
  ["Shift", "shiftKey", "⇧"],
  ["Command", "metaKey", "⌘"],
] as const;

const NAMED_KEYS: Record<string, string> = {
  Space: "Space",
  Enter: "Return",
  Tab: "Tab",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

const KEY_SYMBOLS: Record<string, string> = {
  Return: "↩",
  Tab: "⇥",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

type KeyPress = Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

function acceleratorKey(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1]!;
  if (/^F(?:[1-9]|1[0-9]|20)$/.test(code)) return code;
  return NAMED_KEYS[code] ?? null;
}

/**
 * The accelerator a key press makes, or null while only modifiers are down, when nothing but
 * Shift is held (plain typing), or when ⌘ is alone (every app's own commands). Reads the
 * physical key: on a Mac, ⌥ changes the character typed.
 */
export function shortcutFromKeyPress(press: KeyPress): string | null {
  const key = acceleratorKey(press.code);
  const modifiers = MODIFIERS.filter(([, flag]) => press[flag]).map(([name]) => name);
  if (!key || !modifiers.some((name) => name !== "Shift")) return null;
  if (modifiers.join("+") === "Command") return null;
  return [...modifiers, key].join("+");
}

/** `Alt+Space` as a Mac shows it: ⌥Space. */
export function shortcutLabel(accelerator: string): string {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const symbols = MODIFIERS.filter(([name]) => parts.includes(name)).map(([, , symbol]) => symbol);
  return `${symbols.join("")}${KEY_SYMBOLS[key] ?? key}`;
}

let recording = false;

/** While the settings row records, pressing the current shortcut must not leave Settings. */
export function setShortcutRecording(value: boolean) {
  recording = value;
}

/** Calls `listener` when the global shortcut is pressed in the macOS app; no-ops elsewhere. */
export function onOpenPrimaryShortcut(listener: () => void): () => void {
  const shortcut = desktopBridge()?.shortcut;
  if (!shortcut) return () => undefined;
  return shortcut.onOpenPrimary(() => {
    if (!recording) listener();
  });
}
