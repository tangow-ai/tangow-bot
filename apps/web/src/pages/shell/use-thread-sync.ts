import { ORPCError } from "@orpc/client";
import type { ComputerStatus, ProductEvent, ThreadSnapshot } from "@tangow/contracts";
import {
  appendedEntries,
  blocksOfBotWords,
  botWordsOf,
  isRunTerminalEvent,
  runThreadSubscription,
} from "@tangow/core";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { markOnce } from "../../lib/performance";
import { rpc } from "../../lib/rpc";
import type { ThreadState } from "../../lib/thread-events";
import {
  isComputerStatusEvent,
  isThreadStateEvent,
  reconcileRefreshedThread,
  reduceComputerStatus,
  reduceThreadState,
} from "../../lib/thread-events";
import {
  transcriptCanSnapAfterFrame,
  transcriptEnd,
  transcriptIsNearEnd,
} from "../../lib/transcript-scroll";
import type { BrowserNotifications } from "./use-browser-notifications";
import type { ComputerScreen } from "./use-computer-screen";
import type { Roster } from "./use-roster";
import type { ThreadStore } from "./use-thread-store";

const THREAD_SNAPSHOT_TIMEOUT_MS = 2_000;

/**
 * Answers that take the thread away from this person, unlike a timeout or a server that is down. The
 * API never forbids a read, but a proxy in front of it can: its 403 reads as `FORBIDDEN`.
 */
const REFUSALS: ReadonlySet<string> = new Set(["NOT_FOUND", "UNAUTHORIZED", "FORBIDDEN"]);

function threadSnapshotSignal(parent: AbortSignal): AbortSignal {
  return AbortSignal.any([parent, AbortSignal.timeout(THREAD_SNAPSHOT_TIMEOUT_MS)]);
}

function applyThreadEvent(
  event: ProductEvent,
  commitSnapshot: (next: ThreadState | null) => void,
  commitComputer: (next: ComputerStatus | null) => void,
  snapshotRef: RefObject<ThreadState | null>,
  computerRef: RefObject<ComputerStatus | null>,
  /** A group carries several bots' computer events: only those of the computer it shows apply. */
  group = false,
) {
  if (isThreadStateEvent(event)) {
    const next = reduceThreadState(snapshotRef.current, event);
    commitSnapshot(next);
  }
  if (isComputerStatusEvent(event) && (!group || event.botId === computerRef.current?.botId)) {
    const next = reduceComputerStatus(computerRef.current, event);
    commitComputer(next);
  }
}

/**
 * Keeps the open bot or group thread current: reads it, subscribes to its
 * events, and fans each event out to the roster, notifications and computer.
 */
export function useThreadSync({
  roster,
  store,
  screen,
  searchParams,
  notifyBrowserForEvent,
  refreshRoutines,
}: {
  roster: Roster;
  store: ThreadStore;
  screen: ComputerScreen;
  searchParams: URLSearchParams;
  notifyBrowserForEvent: BrowserNotifications["notifyBrowserForEvent"];
  refreshRoutines: (botId: string) => Promise<void>;
}) {
  const { active, activeGroup, groupId, activeBotId, activeGroupId, botsRef } = roster;
  const { manuallyUnread, setGroups, markBotReadIfVisible, refreshBots } = roster;
  const { snapshotRef, computerRef, commitSnapshot, commitComputer, cacheComputerFor } = store;
  const { expandedHistoryThread, historyEpoch, messageScroll, followingEnd } = store;
  const { refreshComputerScreen, refreshComputerStatus, botIdRef: computerBotId } = screen;
  // Mirrors searchParams for effects that only need to read it once on run,
  // not re-run on every unrelated query-param change (e.g. the SSE subscribe
  // effect below, which should only restart when the active bot changes).
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;
  // Read per event, so silencing the open group takes effect without resubscribing.
  const activeGroupMuted = useRef(false);
  activeGroupMuted.current = activeGroup?.muted ?? false;
  const threadRefreshEpoch = useRef(0);
  const groupRefreshEpoch = useRef(0);
  const readVisibleGroups = useRef(new Set<string>());
  const [widgetEpoch, setWidgetEpoch] = useState(0);
  function refreshWidgets(event: ProductEvent) {
    if (
      appendedEntries(event).some(
        (entry) =>
          entry.type === "home_widget.deleted" ||
          (entry.type === "assistant.text" &&
            entry.payload.blocks.some((block) => block.kind === "widget" && block.homeWidgetId)),
      )
    ) {
      setWidgetEpoch((value) => value + 1);
    }
  }
  const [activityEpoch, setActivityEpoch] = useState(0);

  function snapTranscriptToEndAfterFrame() {
    const queuedElement = messageScroll.current;
    if (!queuedElement) return;
    const queuedScrollTop = queuedElement.scrollTop;
    window.requestAnimationFrame(() => {
      const element = messageScroll.current;
      if (transcriptCanSnapAfterFrame(element, queuedElement, queuedScrollTop)) {
        queuedElement.scrollTop = transcriptEnd(queuedElement);
      }
    });
  }

  /** Reads a bot's thread; a refusal also takes down what was kept of it. */
  async function readOrForget<T>(id: string, read: Promise<T>): Promise<T> {
    try {
      return await read;
    } catch (error) {
      if (error instanceof ORPCError && REFUSALS.has(error.code)) {
        store.recentThread.current?.forget(id);
      }
      throw error;
    }
  }

  /**
   * A message link's own jump reads the thread it opens: this waits for that read instead of making
   * another. Without one in time, the subscription recovers as from any failed read.
   */
  async function openedByJump(signal: AbortSignal): Promise<ThreadSnapshot | null> {
    store.openingJump.current = null;
    // The jump starts in the same commit as this, one effect later.
    await Promise.resolve();
    return Promise.race([
      store.openingJump.current,
      new Promise<null>((resolve) =>
        signal.addEventListener("abort", () => resolve(null), { once: true }),
      ),
    ]);
  }

  /** What stands beside a bot's thread: its computer, routines, taught skills and screen. */
  function showBeside(id: string, computer: ComputerStatus | null) {
    const epoch = historyEpoch.current;
    const request = threadRefreshEpoch.current;
    commitComputer(computer);
    cacheComputerFor(id, { computer });
    void refreshRoutines(id).catch(() => undefined);
    void Promise.all([
      rpc.skills.list({ botId: id }).catch(() => null),
      refreshComputerScreen(id).catch(() => null),
    ]).then(([skills]) => {
      if (
        activeBotId.current !== id ||
        epoch !== historyEpoch.current ||
        request !== threadRefreshEpoch.current
      ) {
        return;
      }
      if (skills) {
        store.setTaughtSkills(skills);
        store.setTaughtSkillsBotId(id);
      }
    });
  }

  function clearBesideGroup() {
    // The computer of the bot whose run waits for you here stays; any other is not this thread's.
    if (!computerBotId.current || computerRef.current?.botId !== computerBotId.current) {
      commitComputer(null);
    }
    store.setRoutines([]);
    store.setRoutinesBotId(null);
  }

  async function refreshGroupThread(id: string, signal?: AbortSignal) {
    const scrollElement = messageScroll.current;
    const stickToEnd = !scrollElement || transcriptIsNearEnd(scrollElement);
    markOnce("rk:renderer:thread-request-start");
    const request = ++groupRefreshEpoch.current;
    const snap = await rpc.threads.get({ groupId: id }, signal ? { signal } : undefined);
    markOnce("rk:renderer:thread-response");
    if (activeGroupId.current !== id || request !== groupRefreshEpoch.current) return snap;
    const reconciled = reconcileRefreshedThread(
      snapshotRef.current,
      snap,
      computerRef.current,
      expandedHistoryThread.current === snap.threadId,
    );
    commitSnapshot(reconciled.snapshot);
    clearBesideGroup();
    // Keep the search-jump viewport; expandedHistoryThread merge still accepts live messages.
    // A jump the person made, even while this read was in flight, ends following the end.
    if (
      stickToEnd &&
      followingEnd.current &&
      (!scrollElement || transcriptIsNearEnd(scrollElement)) &&
      expandedHistoryThread.current !== snap.threadId
    ) {
      snapTranscriptToEndAfterFrame();
    }
    return snap;
  }

  async function refreshThread(id: string, signal?: AbortSignal) {
    const scrollElement = messageScroll.current;
    const stickToEnd = !scrollElement || transcriptIsNearEnd(scrollElement);
    markOnce("rk:renderer:thread-request-start");
    const epoch = historyEpoch.current;
    const request = ++threadRefreshEpoch.current;
    // Apply threads.get as soon as it returns so stop/takeover status is not held behind
    // routines/skills/screen fetches (progress can advance the cursor meanwhile).
    const snap = await readOrForget(
      id,
      rpc.threads.get({ botId: id }, signal ? { signal } : undefined),
    );
    markOnce("rk:renderer:thread-response");
    if (
      activeBotId.current !== id ||
      epoch !== historyEpoch.current ||
      request !== threadRefreshEpoch.current
    ) {
      return snap;
    }
    const reconciled = reconcileRefreshedThread(
      snapshotRef.current,
      snap,
      computerRef.current,
      expandedHistoryThread.current === snap.threadId,
    );
    commitSnapshot(reconciled.snapshot);
    showBeside(id, reconciled.computer);
    // A jump the person made, even while this read was in flight, ends following the end.
    if (
      stickToEnd &&
      followingEnd.current &&
      (!scrollElement || transcriptIsNearEnd(scrollElement)) &&
      expandedHistoryThread.current !== snap.threadId
    ) {
      snapTranscriptToEndAfterFrame();
    }
    return snap;
  }

  useEffect(() => {
    if (!active) return;
    const pendingJump = searchParamsRef.current.get("m");
    store.pinnedAroundRef.current = null;
    screen.showCachedComputer(active.id);
    expandedHistoryThread.current = null;
    historyEpoch.current += 1;
    const abort = new AbortController();
    void runThreadSubscription({
      signal: abort.signal,
      loadInitial: async () => {
        const primed = store.bootstrappedThread.current;
        store.bootstrappedThread.current = null;
        if (primed?.botId === active.id) return primed;
        const signal = threadSnapshotSignal(abort.signal);
        if (!pendingJump) return refreshThread(active.id, signal);
        const opened = await openedByJump(signal);
        if (opened && !abort.signal.aborted) showBeside(active.id, opened.computer ?? null);
        return opened;
      },
      loadHead: () =>
        readOrForget(
          active.id,
          rpc.threads.head({ botId: active.id }, { signal: threadSnapshotSignal(abort.signal) }),
        ),
      refresh: (signal) => refreshThread(active.id, signal),
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor) =>
        rpc.threads.subscribe({ botId: active.id, cursor }, { signal: abort.signal }),
      beforeEvent: (event) => {
        const terminalRunReceipts = store.terminalRunReceipts;
        if (isRunTerminalEvent(event) && event.runId) {
          terminalRunReceipts.current.add(event.runId);
          if (terminalRunReceipts.current.size > 100) {
            const oldest = terminalRunReceipts.current.values().next().value;
            if (oldest !== undefined) terminalRunReceipts.current.delete(oldest);
          }
        }
      },
      applyEvent: (event) =>
        applyThreadEvent(event, commitSnapshot, commitComputer, snapshotRef, computerRef),
      onReplay: () => {
        markBotReadIfVisible(active.id);
        void refreshBots().catch(() => undefined);
        setActivityEpoch((epoch) => epoch + 1);
      },
      onEvent: (event, initial, replayed) => {
        refreshWidgets(event);
        const currentBot = botsRef.current.find((bot) => bot.id === active.id);
        notifyBrowserForEvent(
          event,
          initial.threadId,
          initial.cursor,
          true,
          currentBot?.name ?? active.name,
          currentBot?.notifyOnFinish ?? false,
          false,
        );
        const appended = appendedEntries(event);
        const cut = appended.some((entry) => entry.type === "clear" || entry.type === "rewind");
        const cleared = appended.some((entry) => entry.type === "clear");
        if (replayed) {
          // The reconnect's read kept the older pages the person had loaded: read without them.
          if (cleared && store.leaveJumpWindow()) {
            historyEpoch.current += 1;
            void refreshThread(active.id).catch(() => undefined);
          }
          if (event.type === "bot.archived") void refreshBots(true).catch(() => undefined);
          return;
        }
        if (cleared) {
          store.leaveJumpWindow();
          historyEpoch.current += 1;
        }
        if (isRunTerminalEvent(event)) setActivityEpoch((epoch) => epoch + 1);
        if (event.type === "bot.archived") {
          void refreshBots(true).catch(() => undefined);
        } else if (
          event.type === "bot.spawned" ||
          event.type === "bot.deleted" ||
          event.type === "run.started" ||
          isRunTerminalEvent(event) ||
          cut
        ) {
          void refreshBots().catch(() => undefined);
        }
        const words = botWordsOf(event);
        if (words.length > 0) {
          if (
            words.some((entry) =>
              blocksOfBotWords(entry).some((block) => block.kind === "child_bot"),
            )
          ) {
            void refreshBots().catch(() => undefined);
          }
          markBotReadIfVisible(active.id);
        }
        if (isRunTerminalEvent(event) || event.type === "skill.teaching.stopped") {
          void refreshThread(active.id).catch(() => undefined);
        } else if (isComputerStatusEvent(event)) {
          void refreshComputerStatus(active.id).catch(() => undefined);
        }
      },
    });
    return () => {
      abort.abort();
      // Coming back before another thread is read must not find this state and take it for current.
      if (snapshotRef.current?.botId === active.id) commitSnapshot(null);
    };
  }, [active?.id, markBotReadIfVisible, notifyBrowserForEvent]);

  useEffect(() => {
    if (!groupId || !activeGroup) return;
    manuallyUnread.current.delete(activeGroup.id);
    readVisibleGroups.current.delete(groupId);
    const markVisibleGroupRead = () => {
      if (
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        readVisibleGroups.current.has(groupId)
      )
        return;
      readVisibleGroups.current.add(groupId);
      void rpc.threads
        .markRead({ groupId })
        .then(() => {
          setGroups((current) => {
            const group = current.find((candidate) => candidate.id === groupId);
            if (!group?.unread) return current;
            return current.map((candidate) =>
              candidate.id === groupId ? { ...candidate, unread: false } : candidate,
            );
          });
        })
        .catch(() => {
          readVisibleGroups.current.delete(groupId);
        });
    };
    markVisibleGroupRead();
    window.addEventListener("focus", markVisibleGroupRead);
    document.addEventListener("visibilitychange", markVisibleGroupRead);
    const pendingJump = searchParamsRef.current.get("m");
    store.leaveJumpWindow();
    historyEpoch.current += 1;
    const abort = new AbortController();
    void runThreadSubscription({
      signal: abort.signal,
      loadInitial: async () => {
        const primed = store.bootstrappedThread.current;
        store.bootstrappedThread.current = null;
        if (primed?.groupId === groupId) return primed;
        const signal = threadSnapshotSignal(abort.signal);
        if (!pendingJump) return refreshGroupThread(groupId, signal);
        const opened = await openedByJump(signal);
        if (opened && !abort.signal.aborted) clearBesideGroup();
        return opened;
      },
      loadHead: () => rpc.threads.head({ groupId }, { signal: threadSnapshotSignal(abort.signal) }),
      refresh: (signal) => refreshGroupThread(groupId, signal),
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor) => rpc.threads.subscribe({ groupId, cursor }, { signal: abort.signal }),
      applyEvent: (event) =>
        applyThreadEvent(event, commitSnapshot, commitComputer, snapshotRef, computerRef, true),
      onReplay: () => {
        readVisibleGroups.current.delete(groupId);
        markVisibleGroupRead();
        void refreshBots().catch(() => undefined);
        if (computerBotId.current) {
          void refreshComputerStatus(computerBotId.current).catch(() => undefined);
        }
      },
      onEvent: (event, initial, replayed) => {
        refreshWidgets(event);
        const eventBot = botsRef.current.find((bot) => bot.id === event.botId);
        notifyBrowserForEvent(
          event,
          initial.threadId,
          initial.cursor,
          true,
          eventBot?.name ?? activeGroup.name,
          !activeGroupMuted.current,
          true,
        );
        if (replayed) {
          // A group's read carries no computer, so only these say what happened to the shown one.
          if (event.botId === computerRef.current?.botId) {
            commitComputer(reduceComputerStatus(computerRef.current, event));
          }
          return;
        }
        if (botWordsOf(event).length > 0) {
          readVisibleGroups.current.delete(groupId);
          markVisibleGroupRead();
        }
        if (event.type === "run.started" || isRunTerminalEvent(event)) {
          void refreshBots().catch(() => undefined);
        }
        // A started run is read back for whose it is, which its event does not say.
        if (event.type === "run.started" || isRunTerminalEvent(event)) {
          void refreshGroupThread(groupId).catch(() => undefined);
        } else if (isComputerStatusEvent(event) && event.botId === computerBotId.current) {
          void refreshComputerStatus(event.botId).catch(() => undefined);
        }
      },
    });
    return () => {
      window.removeEventListener("focus", markVisibleGroupRead);
      document.removeEventListener("visibilitychange", markVisibleGroupRead);
      abort.abort();
      // As for a bot's thread above.
      if (snapshotRef.current?.groupId === groupId) commitSnapshot(null);
    };
  }, [activeGroup?.id, groupId, notifyBrowserForEvent]);

  const refreshThreadRef = useRef(refreshThread);
  refreshThreadRef.current = refreshThread;
  const refreshGroupThreadRef = useRef(refreshGroupThread);
  refreshGroupThreadRef.current = refreshGroupThread;
  // Transcript and MessageView are memoized; this must stay referentially stable or every
  // Shell state change re-renders the whole transcript.
  const refreshActiveThread = useCallback(async () => {
    const groupId = activeGroupId.current;
    if (groupId) {
      await refreshGroupThreadRef.current(groupId);
      return;
    }
    const id = activeBotId.current;
    if (!id) return;
    await refreshThreadRef.current(id);
  }, []);

  return {
    activityEpoch,
    widgetEpoch,
    refreshThread,
    refreshGroupThread,
    refreshThreadRef,
    refreshGroupThreadRef,
    refreshActiveThread,
  };
}

export type ThreadSync = ReturnType<typeof useThreadSync>;
