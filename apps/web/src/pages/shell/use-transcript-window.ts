import type { ThreadSnapshot } from "@tangow/contracts";
import { EntryId } from "@tangow/contracts";
import { searchHitThreadTarget, threadEntriesOf, withEntriesAround } from "@tangow/core";
import type { RefObject } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { SetURLSearchParams } from "react-router-dom";
import { useLocation } from "react-router-dom";
import { rpc } from "../../lib/rpc";
import { prependThreadMessagePage } from "../../lib/thread-events";
import type { BotPageView } from "./layout";
import type { PrepareJump } from "./use-mounted-rows";
import type { Roster } from "./use-roster";
import type { ThreadStore } from "./use-thread-store";
import type { ThreadViewState } from "./use-thread-view";

type JumpTarget = { botId?: string; groupId?: string; messageId?: string };

/** Animate when the two views share some context. Skip flying through screens of unrelated text. */
function centerMessage(scroller: HTMLElement | null, rowId: string): boolean {
  const row = scroller?.querySelector(`[data-message-id="${CSS.escape(rowId)}"]`);
  if (!scroller || !row) return false;
  const view = scroller.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const distance = Math.abs((box.top + box.bottom - view.top - view.bottom) / 2);
  const smooth =
    distance < view.height && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  row.scrollIntoView({ behavior: smooth ? "smooth" : "instant", block: "center" });
  return true;
}

/**
 * Which part of the thread's history the transcript shows: the first scroll to
 * the end, older pages, and jumps to a message from a link, a search or a reply.
 */
export function useTranscriptWindow({
  roster,
  store,
  viewRef,
  searchParams,
  setSearchParams,
  refreshRoutines,
  showBotPage,
}: {
  roster: Roster;
  store: ThreadStore;
  viewRef: RefObject<ThreadViewState["view"]>;
  searchParams: URLSearchParams;
  setSearchParams: SetURLSearchParams;
  refreshRoutines: (botId: string) => Promise<void>;
  showBotPage: (view: BotPageView) => void;
}) {
  const { active, activeGroup, groupId, inGroup, activeBotId, activeGroupId } = roster;
  const { snapshot, snapshotRef, routines, routinesBotId, commitSnapshot } = store;
  const { expandedHistoryThread, historyEpoch, jumpGeneration, initiallyScrolledThread } = store;
  const { messageScroll, pinnedAroundRef } = store;
  const prepareJump = useRef<PrepareJump | null>(null);
  const [historyPage, setHistoryPage] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const routineRefetched = useRef(new Set<string>());
  // The `?m=` jump already started: a re-render before the link is stripped (new routines) must not repeat it.
  const linkJump = useRef<string | null>(null);
  // Stripping a link's parameters keeps the entry's state, such as Your turn open beside it.
  const location = useLocation();
  const entryState = useRef(location.state);
  entryState.current = location.state;

  async function loadOlderMessages() {
    const targetBotId = inGroup ? undefined : active?.id;
    const targetGroupId = inGroup ? groupId : undefined;
    const snapshotMatchesTarget = targetGroupId
      ? snapshot?.groupId === targetGroupId
      : snapshot?.botId === targetBotId;
    if (
      (!targetBotId && !targetGroupId) ||
      !snapshotMatchesTarget ||
      snapshot?.olderCursor == null ||
      loadingOlder
    )
      return;
    const epoch = historyEpoch.current;
    const before = snapshot.olderCursor;
    setLoadingOlder(true);
    try {
      const page = await rpc.threads.messages({
        ...(targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! }),
        before,
      });
      if (
        epoch !== historyEpoch.current ||
        activeBotId.current !== targetBotId ||
        activeGroupId.current !== targetGroupId ||
        // The rows it comes before are gone: a jump or a refresh took their place.
        snapshotRef.current?.olderCursor !== before
      )
        return;
      expandedHistoryThread.current = page.threadId;
      store.updateSnapshot((prev) => prependThreadMessagePage(prev, page));
    } finally {
      setLoadingOlder(false);
    }
  }

  /**
   * Shows the page around a message, or the thread's end without one. Returns the thread when it had
   * to read it: one already shown follows its own events.
   */
  async function jumpTo(target: JumpTarget): Promise<ThreadSnapshot | null> {
    const { messageId } = target;
    const threadTarget = searchHitThreadTarget(target);
    const epoch = historyEpoch.current;
    const jumpId = ++jumpGeneration.current;
    const shown = () => {
      const held = snapshotRef.current;
      const same = target.groupId ? held?.groupId === target.groupId : held?.botId === target.botId;
      return same ? held : null;
    };
    const before = shown();
    const [opened, page] = await Promise.all([
      before ? null : rpc.threads.get(threadTarget),
      rpc.threads.messages({
        ...threadTarget,
        ...(messageId ? { around: { entryId: EntryId.parse(messageId) } } : {}),
      }),
    ]);
    // The epoch check drops a jump that raced a conversation clear (or a bot switch): applying
    // the fetched page would pin deleted messages that every later refresh keeps restoring.
    // jumpId drops an older jump that finished after a newer click, a return to the end or a send.
    if (epoch !== historyEpoch.current || jumpId !== jumpGeneration.current) return opened;
    if (target.groupId && activeGroupId.current !== target.groupId) return opened;
    if (target.botId && activeBotId.current !== target.botId) return opened;
    // Events have moved the shown thread on meanwhile: only the entries it shows change.
    const thread = shown() ?? (opened && threadEntriesOf(opened));
    if (!thread) return opened;
    const found = page.entries.find((entry) => entry.id === messageId);
    if (found) {
      expandedHistoryThread.current = page.threadId;
      pinnedAroundRef.current = threadTarget;
      initiallyScrolledThread.current = page.threadId;
    } else if (!messageId) {
      // Only now that the end is there: had its read failed, the window could still be left.
      store.leaveJumpWindow({ snapToEnd: true });
    } else if (pinnedAroundRef.current) {
      // The message is gone: the end stands in for it.
      void jumpTo(threadTarget).catch(() => undefined);
      return opened;
    }
    // Rendered at once: the next frame looks for the target's row.
    flushSync(() => {
      setHistoryPage(jumpId);
      commitSnapshot(
        found || !messageId
          ? withEntriesAround(thread, page, (before ?? opened)?.entries.at(-1))
          : thread,
      );
    });
    window.requestAnimationFrame(() => {
      if (epoch !== historyEpoch.current || jumpId !== jumpGeneration.current) return;
      if (!found) {
        const element = messageScroll.current;
        if (element) {
          element.scrollTop = element.scrollHeight;
          initiallyScrolledThread.current = page.threadId;
        }
        return;
      }
      const rowId = viewRef.current.rowOf.get(found.id) ?? found.id;
      prepareJump.current?.(rowId, () => {
        if (epoch !== historyEpoch.current || jumpId !== jumpGeneration.current) return;
        centerMessage(messageScroll.current, rowId);
      });
    });
    return opened;
  }

  /** Starts a link's jump, which also opens its thread when that is not shown yet. */
  function followLink(target: JumpTarget & { messageId: string }, done: () => void) {
    linkJump.current = target.messageId;
    store.openingJump.current = jumpTo(target);
    void store.openingJump.current.finally(done);
  }

  useEffect(() => {
    const messageId = searchParams.get("m");
    const routineId = searchParams.get("routine");
    if (!messageId) linkJump.current = null;
    // Keep expandedHistoryThread; only strip the jump URL so refresh does not remount.
    const stripJump = () => {
      // The person may have left while the message loaded, a navigation React has not rendered
      // yet: only the browser's own entry says where they are.
      if (new URLSearchParams(window.location.search).get("m") !== messageId) return;
      const next = new URLSearchParams(searchParams);
      next.delete("m");
      setSearchParams(next, { replace: true, state: window.history.state?.usr });
    };
    // Opening the group waits for the roster, and drops a jump begun before it.
    if (inGroup && activeGroup && messageId) {
      if (linkJump.current !== messageId)
        followLink({ groupId: activeGroup.id, messageId }, stripJump);
      return;
    }
    if (!active) return;
    if (routineId && routinesBotId === active.id) {
      const routine = routines.find((item) => item.id === routineId);
      // A routine the bot just created may be newer than the list: fetch it once before giving up.
      if (!routine && !routineRefetched.current.has(routineId)) {
        routineRefetched.current.add(routineId);
        void refreshRoutines(active.id).catch(() => undefined);
        return;
      }
      showBotPage({
        tab: "routines",
        detail: routine ? { kind: "routine", routineId: routine.id } : null,
      });
      const next = new URLSearchParams(searchParams);
      next.delete("routine");
      setSearchParams(next, { replace: true, state: entryState.current });
    }
    if (messageId && linkJump.current !== messageId)
      followLink({ botId: active.id, messageId }, stripJump);
  }, [
    active?.id,
    activeGroup?.id,
    inGroup,
    routines,
    routinesBotId,
    searchParams,
    setSearchParams,
    showBotPage,
  ]);

  useLayoutEffect(() => {
    const pin = pinnedAroundRef.current;
    if (inGroup) {
      if (!groupId || !snapshot || snapshot.groupId !== groupId) return;
      if (initiallyScrolledThread.current === snapshot.threadId) return;
      if (expandedHistoryThread.current === snapshot.threadId) return;
      if (pin?.groupId === groupId) return;
    } else {
      if (!active || !snapshot || snapshot.botId !== active.id) return;
      if (initiallyScrolledThread.current === snapshot.threadId) return;
      if (expandedHistoryThread.current === snapshot.threadId) return;
      if (pin?.botId === active.id) return;
    }
    const element = messageScroll.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    initiallyScrolledThread.current = snapshot.threadId;
  }, [active, groupId, inGroup, snapshot?.botId, snapshot?.groupId, snapshot?.threadId]);

  const loadOlderMessagesRef = useRef(loadOlderMessages);
  loadOlderMessagesRef.current = loadOlderMessages;
  const jumpToRef = useRef(jumpTo);
  jumpToRef.current = jumpTo;
  const loadOlder = useCallback(() => loadOlderMessagesRef.current(), []);
  const showLatest = useCallback(() => {
    // Either way, a jump still loading gives way to it.
    if (pinnedAroundRef.current)
      void jumpToRef.current(pinnedAroundRef.current).catch(() => undefined);
    else jumpGeneration.current += 1;
  }, []);
  const jumpToReplyMessage = useCallback((messageId: string, mount: PrepareJump) => {
    // Invalidate any earlier history read at click time, before yielding to mount the reply.
    const jumpId = ++jumpGeneration.current;
    const epoch = historyEpoch.current;
    const rowId = viewRef.current.rowOf.get(messageId) ?? messageId;
    mount(rowId, () => {
      if (epoch !== historyEpoch.current || jumpId !== jumpGeneration.current) return;
      if (centerMessage(messageScroll.current, rowId)) return;
      const groupId = activeGroupId.current;
      if (groupId) {
        void jumpToRef.current({ groupId, messageId });
        return;
      }
      const botId = activeBotId.current;
      if (botId) void jumpToRef.current({ botId, messageId });
    });
  }, []);

  return { prepareJump, historyPage, loadingOlder, loadOlder, showLatest, jumpToReplyMessage };
}

export type TranscriptWindow = ReturnType<typeof useTranscriptWindow>;
