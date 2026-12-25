import type { ProductEvent } from "@tangow/contracts";
import { abortableDelay } from "@tangow/core";

type Cursor = { cursor?: number };

/**
 * Follows a thread's events until `signal` aborts. The stream carries on from the last event it
 * brought, so a drop loses none; what the server already held by then comes back as `missed`, and
 * the caller reads the state around it once, in `onCaughtUp`, instead of once per event.
 */
export async function followThread(options: {
  signal: AbortSignal;
  /** Where the first load left the thread; null when it failed. */
  loaded: Cursor | null;
  /** Reads the thread again, or only its head. Null when the server did not answer. */
  readAgain: () => Promise<Cursor | null>;
  subscribe: (cursor: number, onEvent: (event: ProductEvent) => void) => Promise<void>;
  onEvent: (event: ProductEvent, missed: boolean) => void;
  onCaughtUp: () => void;
}): Promise<void> {
  const { signal } = options;
  let cursor = options.loaded?.cursor;
  let caughtUpTo = cursor;
  // What the caller's state around the thread already reflects.
  let known = cursor;
  let retryMs = 250;
  while (!signal.aborted) {
    if (cursor !== undefined && caughtUpTo !== undefined) {
      const seen = caughtUpTo;
      await options
        .subscribe(cursor, (event) => {
          retryMs = 250;
          options.onEvent(event, event.seq <= seen);
          cursor = Math.max(cursor ?? -1, event.seq);
          known = Math.max(known ?? -1, event.seq);
        })
        .catch(() => undefined);
    }
    caughtUpTo = undefined;
    while (caughtUpTo === undefined) {
      // The network is rarely back at once: reading before the wait would only fail.
      await abortableDelay(retryMs, signal);
      if (signal.aborted) return;
      retryMs = Math.min(retryMs * 2, 5_000);
      caughtUpTo = (await options.readAgain().catch(() => null))?.cursor;
      if (signal.aborted) return;
    }
    cursor ??= caughtUpTo;
    if (known === undefined || caughtUpTo > known) {
      known = caughtUpTo;
      options.onCaughtUp();
    }
  }
}
