import type { ProductEvent } from "@tangow/contracts";
import { abortableDelay } from "./async.js";

/** A server too busy to answer sooner must still land the read a reconnect depends on. */
const REFRESH_TIMEOUT_MS = 10_000;

type ThreadHead = { threadId: string; cursor: number };

/** Recover a durable event stream while its caller owns snapshot commits and UI effects. */
export async function runThreadSubscription(options: {
  signal: AbortSignal;
  loadInitial: () => Promise<ThreadHead | null>;
  loadHead: () => Promise<ThreadHead | null>;
  refresh: (signal: AbortSignal) => Promise<unknown>;
  currentSnapshot: () => ThreadHead | null;
  subscribe: (cursor: number) => Promise<AsyncIterable<ProductEvent>>;
  beforeEvent?: (event: ProductEvent) => void;
  applyEvent: (event: ProductEvent) => void;
  /** A reconnect replays what it missed: called once for all of it, not per event. */
  onReplay?: () => void;
  /** `replayed`: the reconnect's own read holds this event, or will. Nothing to read again for it. */
  onEvent: (event: ProductEvent, initial: ThreadHead, replayed: boolean) => void;
}): Promise<void> {
  const { signal } = options;
  const wait = async (ms: number) => {
    await abortableDelay(ms, signal);
    return !signal.aborted;
  };
  const refresh = () =>
    options.refresh(AbortSignal.any([signal, AbortSignal.timeout(REFRESH_TIMEOUT_MS)])).then(
      () => true,
      () => false,
    );
  let initial = await options.loadInitial().catch(() => null);
  if (signal.aborted) return;
  let headRetryMs = 250;
  while (!initial && !signal.aborted) {
    initial = await options.loadHead().catch(() => null);
    if (initial) break;
    if (!(await wait(headRetryMs))) return;
    headRetryMs = Math.min(headRetryMs * 2, 5_000);
  }
  if (!initial || signal.aborted) return;
  const head = initial;
  let cursor = head.cursor;
  // A snapshot from before the head, kept from an earlier visit, misses the events in between.
  const caughtUp = () => {
    const committed = options.currentSnapshot();
    return committed?.threadId === head.threadId && committed.cursor >= head.cursor
      ? committed
      : null;
  };
  let snapshotReady = caughtUp() !== null;
  const pendingSnapshotEvents: ProductEvent[] = [];
  if (!snapshotReady) {
    void (async () => {
      let snapshotRetryMs = 250;
      while (!snapshotReady && !signal.aborted) {
        if (!(await wait(snapshotRetryMs))) return;
        await refresh();
        if (signal.aborted) return;
        const committed = caughtUp();
        if (committed) {
          snapshotReady = true;
          for (const event of pendingSnapshotEvents.splice(0)) {
            if (event.seq > committed.cursor) options.applyEvent(event);
          }
          return;
        }
        snapshotRetryMs = Math.min(snapshotRetryMs * 2, 5_000);
      }
    })();
  }
  let retryMs = 250;
  let refreshedThrough = head.cursor;
  const reread = async () => {
    const landed = await refresh();
    const committed = options.currentSnapshot();
    if (committed?.threadId === head.threadId) {
      refreshedThrough = Math.max(refreshedThrough, committed.cursor);
    }
    return landed;
  };
  let landed = true;
  // Events went by as replayed while the read was missing: `onReplay` has yet to follow it.
  let owed = false;
  const settle = () => {
    if (!landed || !owed) return;
    owed = false;
    options.onReplay?.();
  };
  while (!signal.aborted) {
    let replaying = false;
    const dropped = new AbortController();
    try {
      const events = await options.subscribe(cursor);
      if (!landed) {
        // The stream is back before the read: one read, retried, stands in for one per event.
        const over = AbortSignal.any([signal, dropped.signal]);
        void (async () => {
          for (let ms = 250; !landed; ms = Math.min(ms * 2, 5_000)) {
            await abortableDelay(ms, over);
            const again = !over.aborted && (await reread());
            if (over.aborted) return;
            landed = again;
          }
          settle();
        })();
      }
      for await (const event of events) {
        if (signal.aborted) break;
        cursor = Math.max(cursor, event.seq);
        retryMs = 250;
        options.beforeEvent?.(event);
        const held = event.seq <= refreshedThrough;
        const replayed = held || !landed;
        if (!landed) owed = true;
        if (replayed && !replaying) {
          replaying = true;
          options.onReplay?.();
        }
        if (held) {
          // Applying it again would take the thread back to that event.
        } else if (snapshotReady && options.currentSnapshot()?.threadId === event.threadId) {
          options.applyEvent(event);
        } else if (!snapshotReady) {
          pendingSnapshotEvents.push(event);
        }
        options.onEvent(event, head, replayed);
      }
    } catch {
      // Reconnect from the last durable event after a transient transport failure.
    }
    dropped.abort();
    if (!(await wait(retryMs))) return;
    retryMs = Math.min(retryMs * 2, 5_000);
    landed = await reread();
    settle();
  }
}
