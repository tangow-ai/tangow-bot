let wasInPill = false;
let pressed = false;
let leftForPill: HTMLElement | null = null;

function noteFocus({ type, target }: Event) {
  wasInPill = target instanceof Element && target.closest(".rk-voice-pill") !== null;
  if (type === "pointerdown") pressed = wasInPill;
  if (wasInPill || type !== "focusin" || !(target instanceof HTMLElement)) return;
  if (!target.closest('[role="dialog"], [role="alertdialog"], [aria-hidden="true"]'))
    leftForPill = target;
}
if (typeof document !== "undefined") {
  document.addEventListener("focusin", noteFocus);
  document.addEventListener("pointerdown", noteFocus, true);
  document.addEventListener("keydown", () => (pressed = false), true);
}

const isFocusLost = () => document.activeElement === document.body;

export function focusIfLost(element: HTMLElement | null) {
  if (isFocusLost()) element?.focus();
}

/** Space on "Resume" opens the microphone: it only takes a focus the pill already had. */
export function focusIfLeftPill(element: HTMLElement | null) {
  if (wasInPill) focusIfLost(element);
}

/** The pill itself keeps a lost focus: a key still held would press one of its buttons. */
export function focusPillIfLost(element: HTMLElement | null) {
  const pill = element?.closest<HTMLElement>(".rk-voice-pill");
  if (!pill || !isFocusLost()) return;
  pill.tabIndex = -1;
  pill.focus();
  return () => {
    pill.blur();
    pill.removeAttribute("tabindex");
  };
}

/** A finger or a mouse used the pill: a focus given to a field then would raise the keyboard. */
export const wasPillPressed = () => pressed;

/** Back to what the person left for the pill. False when that is gone, or cannot take the focus. */
export function focusWhatPillTook() {
  leftForPill?.focus();
  return !isFocusLost();
}
