import type { KeyboardEvent } from "react";

/** For what opens the microphone: a held Enter repeats, and would press a button that just took the focus. */
export function ignoreHeldKey(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}
