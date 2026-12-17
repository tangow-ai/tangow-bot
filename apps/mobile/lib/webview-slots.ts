import { useEffect, useState } from "react";

/** How many Library cards may draw their widget page at once: each is a live web view. */
export const WEBVIEW_SLOTS = 8;

const holders = new Set<symbol>();
const waiting = new Set<() => void>();

function publish() {
  // Read from a development bundle only: the count of live web views on the Library.
  if (typeof __DEV__ !== "undefined" && __DEV__) {
    (globalThis as { __tangowLibraryWebViews?: number }).__tangowLibraryWebViews = holders.size;
  }
}

/**
 * Asks for one live web view. `grant` runs once a slot is free, now or when another card lets go.
 * The returned function gives the slot back, or withdraws the request.
 */
export function requestWebViewSlot(grant: () => void): () => void {
  const token = Symbol();
  const claim = () => {
    if (holders.size >= WEBVIEW_SLOTS) return;
    waiting.delete(claim);
    holders.add(token);
    publish();
    grant();
  };
  waiting.add(claim);
  claim();
  return () => {
    waiting.delete(claim);
    if (!holders.delete(token)) return;
    publish();
    for (const next of waiting) {
      if (holders.size >= WEBVIEW_SLOTS) break;
      next();
    }
  };
}

/** Whether this card holds a slot, for as long as it is mounted. */
export function useWebViewSlot(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => requestWebViewSlot(() => setHeld(true)), []);
  return held;
}
