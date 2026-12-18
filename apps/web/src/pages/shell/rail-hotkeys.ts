import type { RailCommand } from "./rail-state";

/** The letter a shortcut means: the typed one on a Latin layout, else the key's place on QWERTY. */
function letterOf(event: KeyboardEvent): string | null {
  if (/^[a-z]$/i.test(event.key)) return event.key.toLowerCase();
  return event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : null;
}

/**
 * The rail's shortcuts: ⌘J the primary bot, ⌘1 Home, ⌘2 Your turn, ⌘3 the Library, ⌃⌘S the column (Ctrl and
 * Ctrl+Shift+S off Apple). Digits are read by their key's place, since AZERTY types "&" for 1.
 */
export function railHotkey(event: KeyboardEvent, apple: boolean): RailCommand | null {
  if (event.repeat || event.isComposing || event.altKey) return null;
  const mod = apple ? event.metaKey : event.ctrlKey;
  if (!mod) return null;
  const letter = letterOf(event);
  const column = apple ? event.ctrlKey && !event.shiftKey : event.shiftKey && !event.metaKey;
  if (column) return letter === "s" ? "toggle-column" : null;
  if (event.shiftKey || (apple ? event.ctrlKey : event.metaKey)) return null;
  if (event.code === "Digit1") return "home";
  if (event.code === "Digit2") return "your-turn";
  if (event.code === "Digit3") return "library";
  return letter === "j" ? "primary" : null;
}

/** Where the keyboard belongs to something open: a dialog or confirmation, a menu, a select's list. */
const HOLDS_KEYBOARD = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]';

/** Whether focus sits inside something that keeps the keyboard from the rail. */
export function keyboardHeld(focused: Element | null): boolean {
  return Boolean(focused?.closest(HOLDS_KEYBOARD));
}
