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
import { hasRenderableBlock } from "../../lib/message-blocks";
import { rpc } from "../../lib/rpc";
import type { ThreadState } from "../../lib/thread-events";
import {
  activeThreadRuns,
  applyThreadSendReceipt,
  clearActiveThreadRuns,
  isThreadStateEvent,
  reconcileRefreshedThread,
  reduceThreadState,
} from "../../lib/thread-events";
import { isWorking } from "../shell/use-thread-view";
import { reopened, rowsSinceOpened } from "./exchange";

const SNAPSHOT_TIMEOUT_MS = 2_000;

/** The person's primary bot, whose thread the bar writes to, in the space it lives in. */
type Primary = { bot: Bot; spaceId: string };

/**
 * The primary bot's thread, read and written with the same calls as the app's thread but none of
 * its side effects: no roster, screen, routines or notifications, which the app's own window
 * already handles. Every call names the primary bot's space, whichever space the app shows.
 */
export function useQuickBarThread() {
  const { t } = useLingui();
  const [primary, setPrimary] = useState<Primary | null>(null);
  const [dictationTranscribe, setDictationTranscribe] = useState(false);
  const [snapshot, setSnapshot] = useState<ThreadState | null>(null);
  const snapshotRef = useRef<ThreadState | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string> | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const showSteps = useDebugMode();

  const commit = useCallback((next: ThreadState | null) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const me = await rpc.me();
      if (!me.primaryBotId || !me.primarySpaceId) return;
      const context = { spaceId: me.primarySpaceId };
      const [bot, voice] = await Promise.all([
        rpc.bots.get({ botId: me.primaryBotId }, { context }),
        rpc.voice.status(undefined, { context }).catch(() => null),
      ]);
      if (cancelled) return;
      setPrimary({ bot, spaceId: me.primarySpaceId });
      setDictationTranscribe(Boolean(voice?.transcribe));
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const botId = primary?.bot.id;
  const spaceId = primary?.spaceId;

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (!botId || !spaceId) return null;
      const snap = await rpc.threads.get(
        { botId },
        {
          context: { spaceId },
          signal: AbortSignal.any([
            ...(signal ? [signal] : []),
            AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
          ]),
        },
      );
      commit(reconcileRefreshedThread(snapshotRef.current, snap, null).snapshot);
      return snap;
    },
    [botId, spaceId, commit],
  );

  useEffect(() => {
    if (!botId || !spaceId) return;
    const abort = new AbortController();
    const context = { spaceId };
    void runThreadSubscription({
      signal: abort.signal,
      loadInitial: () => refresh(abort.signal),
      loadHead: () =>
        rpc.threads.head(
          { botId },
          {
            context,
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS)]),
          },
        ),
      refresh: () => refresh(abort.signal),
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor) =>
        rpc.threads.subscribe({ botId, cursor }, { context, signal: abort.signal }),
      applyEvent: (event) => {
        if (isThreadStateEvent(event)) commit(reduceThreadState(snapshotRef.current, event));
      },
      onEvent: (event) => {
        if (isRunTerminalEvent(event)) void refresh(abort.signal).catch(() => undefined);
      },
    });
    return () => abort.abort();
  }, [botId, spaceId, refresh, commit]);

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
  useEffect(() => {
    const onFocus = () => {
      if (snapshotRef.current === null) return;
      setOpened((current) => reopened(latest.current.rows, current, latest.current.running));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!botId || !spaceId || !trimmed || sending) return;
      setSending(true);
      setSendError(null);
      try {
        const { runId, taskId } = await rpc.threads.send(
          { botId, clientNonce: crypto.randomUUID(), text: trimmed },
          { context: { spaceId } },
        );
        if (runId && taskId) {
          commit(applyThreadSendReceipt(snapshotRef.current, { botId, runId, taskId }));
        }
        setSending(false);
        await refresh();
      } catch (error) {
        setSendError(error instanceof Error ? error.message : t`Failed to send message`);
      } finally {
        setSending(false);
      }
    },
    [botId, spaceId, sending, refresh, commit, t],
  );

  const stop = useCallback(async () => {
    if (!botId || !spaceId) return;
    setSendError(null);
    try {
      await rpc.threads.stop({ botId }, { context: { spaceId } });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : t`Failed to stop`);
      return;
    }
    // Stop has no terminal event: the run's state clears here, before the refresh.
    const current = snapshotRef.current;
    if (current) commit(clearActiveThreadRuns(current));
    await refresh().catch(() => undefined);
  }, [botId, spaceId, refresh, commit, t]);

  return {
    bot: primary?.bot ?? null,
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
