import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@tangow/contracts";
import {
  drawsNothing,
  isActive,
  isRunTerminalEvent,
  projectThreadView,
  runThreadSubscription,
} from "@tangow/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDebugMode } from "../../lib/debug-mode";
import { desktopBridge } from "../../lib/desktop";
import { hasRenderableBlock } from "../../lib/message-blocks";
import { rpc, setWindowSpace } from "../../lib/rpc";
import { sendFailureText } from "../../lib/send-failure";
import type { ThreadState } from "../../lib/thread-events";
import {
  activeThreadRuns,
  applyThreadSendReceipt,
  clearActiveThreadRuns,
  isThreadStateEvent,
  reconcileRefreshedThread,
  reduceThreadState,
} from "../../lib/thread-events";
import { sendDeadline, unlessArrived, useSendAttempt } from "../../lib/use-send-attempt";
import { isWorking } from "../shell/use-thread-view";
import { reopened, rowsSinceOpened } from "./exchange";

const SNAPSHOT_TIMEOUT_MS = 2_000;

function snapshotSignal(parent: AbortSignal): AbortSignal {
  return AbortSignal.any([parent, AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS)]);
}

/** Hides the bar and opens the primary bot in the app's own window. */
export function openInApp() {
  void desktopBridge()?.quickBar?.openInApp();
}

/**
 * The primary bot's thread, read and written with the same calls as the app's thread but none of
 * its side effects: no roster, screen, routines or notifications, which the app's own window
 * already handles. The window's calls go to the primary bot's space, whichever space the app shows.
 */
export function useQuickBarThread() {
  const { t } = useLingui();
  const [bot, setBot] = useState<Bot | null>(null);
  const [dictationTranscribe, setDictationTranscribe] = useState(false);
  const [snapshot, setSnapshot] = useState<ThreadState | null>(null);
  const snapshotRef = useRef<ThreadState | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string> | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const showSteps = useDebugMode();
  const { attemptFor, settle } = useSendAttempt(snapshot?.entries);

  const commit = useCallback((next: ThreadState | null) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const botId = bot?.id;

  const refresh = useCallback(
    async (signal = AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS)) => {
      if (!botId) return null;
      const snap = await rpc.threads.get({ botId }, { signal });
      commit(reconcileRefreshedThread(snapshotRef.current, snap, null).snapshot);
      return snap;
    },
    [botId, commit],
  );

  useEffect(() => {
    if (!botId) return;
    const abort = new AbortController();
    void runThreadSubscription({
      signal: abort.signal,
      loadInitial: () => refresh(snapshotSignal(abort.signal)),
      loadHead: () => rpc.threads.head({ botId }, { signal: snapshotSignal(abort.signal) }),
      refresh,
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor) => rpc.threads.subscribe({ botId, cursor }, { signal: abort.signal }),
      applyEvent: (event) => {
        if (isThreadStateEvent(event)) commit(reduceThreadState(snapshotRef.current, event));
      },
      onEvent: (event, _initial, replayed) => {
        if (!replayed && isRunTerminalEvent(event)) {
          void refresh(snapshotSignal(abort.signal)).catch(() => undefined);
        }
      },
    });
    return () => abort.abort();
  }, [botId, refresh, commit]);

  const entries = snapshot?.entries;
  const layer = snapshot?.layer;
  const view = useMemo(
    () =>
      projectThreadView(entries ?? [], {
        rendersNothing: (item) =>
          drawsNothing(item, (blocks) => hasRenderableBlock(blocks, showSteps)),
        progress: layer,
        imageStacks: true,
      }),
    [entries, layer, showSteps],
  );
  const runs = activeThreadRuns(snapshot);
  const working = runs.some((run) => isWorking(run, view));
  const running = runs.some((run) => isActive(run.status));
  const workingStartedAt = working
    ? Math.min(...runs.map((run) => new Date(run.startedAt ?? run.createdAt).getTime()))
    : undefined;

  const rows = useMemo(() => rowsSinceOpened(view.rows, opened), [view.rows, opened]);

  // The bar opens on what the thread holds once it is read: only what follows shows.
  const loaded = snapshot !== null;
  useEffect(() => {
    if (loaded) setOpened((current) => current ?? reopened(view.rows, null, false));
  }, [loaded, view.rows]);

  const latest = useRef({ rows: view.rows, running });
  latest.current = { rows: view.rows, running };
  // The window is reused, so each opening reads the primary bot again: the person may have
  // changed it, and a failed read is retried. With nothing to draw, the press opens the app.
  useEffect(() => {
    let cancelled = false;
    let drawn: string | null = null;
    // Hidden, the bar must not pull the app forward: only the press that showed it may.
    const openIfShown = () => {
      if (document.hasFocus()) openInApp();
    };
    const load = async () => {
      // A hanging server counts as a failed read, so the press still lands somewhere.
      const signal = AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS);
      try {
        const me = await rpc.me(undefined, { signal });
        if (cancelled) return;
        if (!me.primaryBotId || !me.primarySpaceId) {
          drawn = null;
          setBot(null);
          openIfShown();
          return;
        }
        setWindowSpace(me.primarySpaceId);
        const [next, voice] = await Promise.all([
          rpc.bots.get({ botId: me.primaryBotId }, { signal }),
          rpc.voice.status(undefined, { signal }).catch(() => null),
        ]);
        if (cancelled) return;
        if (drawn !== next.id) {
          // Another primary: its thread starts over.
          commit(null);
          setOpened(null);
        }
        drawn = next.id;
        setBot(next);
        setDictationTranscribe(Boolean(voice?.transcribe));
      } catch {
        if (!cancelled && drawn === null) openIfShown();
      }
    };
    const onFocus = () => {
      void load();
      if (snapshotRef.current === null) return;
      setOpened((current) => reopened(latest.current.rows, current, latest.current.running));
    };
    void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [commit]);

  /** False when the message did not leave: the composer takes its text back. */
  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const trimmed = text.trim();
      if (!botId || !trimmed || sending) return false;
      setSending(true);
      setSendError(null);
      try {
        const attempt = attemptFor({ botId, text: trimmed });
        const { runId, taskId } = await rpc.threads
          .send({ botId, clientNonce: attempt.nonce, text: trimmed }, { signal: sendDeadline() })
          .catch(unlessArrived(attempt));
        settle(attempt);
        if (runId && taskId) {
          commit(applyThreadSendReceipt(snapshotRef.current, { botId, runId, taskId }));
        }
        // The message is in the log: a failed refresh is not a failed send, the feed catches up.
        void refresh().catch(() => undefined);
        return true;
      } catch (error) {
        setSendError(sendFailureText(error, t`Argh, your message didn't send`));
        return false;
      } finally {
        setSending(false);
      }
    },
    [botId, sending, attemptFor, settle, refresh, commit, t],
  );

  const stop = useCallback(async () => {
    if (!botId) return;
    setSendError(null);
    try {
      await rpc.threads.stop({ botId });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : t`Failed to stop`);
      return;
    }
    // Stop has no terminal event: the run's state clears here, before the refresh.
    const current = snapshotRef.current;
    if (current) commit(clearActiveThreadRuns(current));
    await refresh().catch(() => undefined);
  }, [botId, refresh, commit, t]);

  return {
    bot,
    view,
    rows,
    working,
    running,
    workingStartedAt,
    dictationTranscribe,
    sending,
    sendError,
    clearSendError: () => setSendError(null),
    send,
    stop,
    refresh,
  };
}
