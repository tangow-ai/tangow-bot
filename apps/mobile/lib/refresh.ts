import { ACTIVE_RUN_STATUSES, isWorkingStatus } from "@tangow/core";
import type { MobileSnapshot } from "./api";

const ACTIVE_REFRESH_STATUSES = new Set(["queued", "leased", "running"]);
/** A cancelled run has no event of its own: only one of these entries says it ended. */
const RUN_ENDINGS = new Set(["run.finished", "run.recap", "routine.finished"]);
/** The longest a chat in front goes without its whole page: a renamed member, say, comes with no event. */
const PAGE_READ_MS = 30_000;

export function threadRefreshDelayMs(runStatus: string | undefined): number {
  return ACTIVE_REFRESH_STATUSES.has(runStatus ?? "") ? 1_500 : 5_000;
}

export type ThreadHead = { threadId: string; cursor: number };

export type HeldThread = {
  snap: MobileSnapshot | null;
  /** The cards still waiting on an answer. */
  open: readonly { runId: string }[];
};

/** Whether the server's page says more than the held one, which the event stream also moves on. */
function pageIsBehind({ snap, open }: HeldThread, head: ThreadHead): boolean {
  if (snap?.threadId !== head.threadId || (snap.cursor ?? -1) < head.cursor) return true;
  // The event of a run does not say whose it is or since when, nor that it now waits on its card.
  const runs = snap.activeRuns ?? (snap.run ? [snap.run] : []);
  const ended = new Set(
    snap.entries.flatMap((entry) => (RUN_ENDINGS.has(entry.type) ? [entry.runId] : [])),
  );
  if (
    runs.some(
      (run) =>
        !run.createdAt ||
        (isWorkingStatus(run.status) && open.some((card) => card.runId === run.id)) ||
        (ACTIVE_RUN_STATUSES.some((active) => active === run.status) && ended.has(run.id)),
    )
  ) {
    return true;
  }
  // Nor does the message of someone new in a group say their name.
  const people = snap.people;
  return (
    people !== undefined &&
    snap.entries.some(
      (entry) =>
        entry.type === "user.message" &&
        entry.payload.authorId !== undefined &&
        !people.some((person) => person.userId === entry.payload.authorId),
    )
  );
}

/**
 * Checks an open chat every `delayMs` in case its event stream missed something. The whole page is
 * heavy, so it is read only when the thread's head is ahead of what the chat holds by the time the
 * head arrives, when the head cannot be read, and every 30 s. Returns the stop function.
 */
export function startThreadPoll(options: {
  delayMs: number;
  /** Whether the chat is in front, on its latest page. */
  showing: () => boolean;
  held: () => HeldThread;
  /** When the page was last read. */
  pageReadAt: () => number;
  readHead: () => Promise<ThreadHead>;
  readPage: () => Promise<unknown>;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const pageNeeded = async () => {
    if (Date.now() - options.pageReadAt() >= PAGE_READ_MS) return true;
    const head = await options.readHead().catch(() => null);
    // The screen may have moved on, or jumped to an older message, while the head was on its way.
    if (stopped || !options.showing()) return false;
    return !head || pageIsBehind(options.held(), head);
  };
  const tick = async () => {
    if (options.showing() && (await pageNeeded())) {
      await options.readPage().catch(() => undefined);
    }
    if (!stopped) schedule();
  };
  const schedule = () => {
    timer = setTimeout(() => void tick(), options.delayMs);
  };
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
