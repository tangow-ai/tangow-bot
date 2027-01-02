import type { Bot, ProductEvent, Run } from "@tangow/contracts";
import { answersSpokenRequest, botWordsOf, isSecretAskBlock } from "@tangow/core";
import type { RefObject } from "react";
import { useCallback, useRef } from "react";
import {
  deliverBrowserNotification as deliverNativeBrowserNotification,
  shouldNotifyBrowser,
} from "../../lib/browser-notifications";
import type { ThreadState } from "../../lib/thread-events";
import type { LiveVoice } from "./use-voice";

type PendingBrowserNotification = {
  event: ProductEvent;
  botId: string;
  botName: string;
  groupNotification: boolean;
};

/** The bot whose desktop notifications a live voice replaces: none while it opens or is paused, and
    a silent one only while its card floats over the other apps, for what was asked `since`, and
    while no secret is awaited: its card then hides what it says. */
export function voiceOnBot(
  live:
    | (Pick<LiveVoice, "phase" | "silent" | "since" | "microphone"> & { bot?: { id: string } })
    | null,
  afloat: boolean,
) {
  if (live?.phase !== "on" || !live.bot) return undefined;
  if (live.silent && (!afloat || live.microphone === "held")) return undefined;
  return { id: live.bot.id, silent: live.silent, since: live.since };
}

/**
 * Notifies the browser when a run the person is not watching finishes, and
 * holds notifications back until the permission prompt is answered.
 */
export function useBrowserNotifications(
  botsRef: RefObject<Bot[]>,
  snapshotRef: RefObject<ThreadState | null>,
  voiceOnBotRef: RefObject<ReturnType<typeof voiceOnBot>>,
) {
  /** The open thread's runs as they started: its state drops a run as it ends. */
  const startedRuns = useRef(new Map<string, { trigger: Run["trigger"]; startedAt: string }>());
  const voiceReports = useCallback((event: ProductEvent): boolean => {
    const { run, entries = [] } = snapshotRef.current ?? {};
    if (run?.startedAt && !startedRuns.current.has(run.id))
      startedRuns.current.set(run.id, { trigger: run.trigger, startedAt: run.startedAt });
    const voice = voiceOnBotRef.current;
    if (!voice || event.botId !== voice.id) return false;
    if (!voice.silent) return true;
    const words = botWordsOf(event);
    if (words.some((said) => said.type === "assistant.ask" && isSecretAskBlock(said.payload.block)))
      return false;
    const started = startedRuns.current.get(words[0]?.runId ?? event.runId ?? "");
    return (
      started !== undefined &&
      voice.since !== undefined &&
      answersSpokenRequest(started, entries, voice.since)
    );
  }, []);
  const notifiedBrowserEvents = useRef(new Set<string>());
  const pendingBrowserNotifications = useRef(new Map<string, PendingBrowserNotification>());
  const deliverBrowserNotification = useCallback((pending: PendingBrowserNotification): boolean => {
    const currentBot = botsRef.current.find((bot) => bot.id === pending.botId);
    if (!currentBot || typeof Notification === "undefined") return true;
    const result = deliverNativeBrowserNotification(
      pending.event,
      currentBot.name || pending.botName,
      {
        enabled: pending.groupNotification || currentBot.notifyOnFinish,
        pageVisible: document.visibilityState === "visible",
        windowFocused: document.hasFocus(),
        permission: Notification.permission,
        notifiedEventIds: notifiedBrowserEvents.current,
        show: (title, body, tag) => new Notification(title, { body, tag }),
      },
    );
    return result !== "pending";
  }, []);
  const flushPendingBrowserNotifications = useCallback(() => {
    for (const [threadId, pending] of pendingBrowserNotifications.current) {
      if (deliverBrowserNotification(pending)) {
        pendingBrowserNotifications.current.delete(threadId);
      }
    }
  }, [deliverBrowserNotification]);
  const notifyBrowserForEvent = useCallback(
    (
      event: ProductEvent,
      subscribedThreadId: string | undefined,
      initialCursor: number,
      streamReady: boolean,
      botName: string,
      enabled: boolean,
      groupNotification: boolean,
    ) => {
      const botId = event.botId;
      if (typeof botId !== "string") return;
      if (!groupNotification && voiceReports(event)) return;
      const eligible = shouldNotifyBrowser(event, {
        subscribedThreadId: subscribedThreadId ?? "",
        initialCursor,
        streamReady,
        pageVisible: document.visibilityState === "visible",
        windowFocused: document.hasFocus(),
        permission: "granted",
        notifiedEventIds: notifiedBrowserEvents.current,
      });
      if (!eligible || !enabled) return;
      const pending = {
        event,
        botId,
        botName,
        groupNotification,
      } satisfies PendingBrowserNotification;
      if (typeof Notification === "undefined" || Notification.permission === "denied") return;
      if (Notification.permission === "default") {
        pendingBrowserNotifications.current.set(event.threadId, pending);
        return;
      }
      if (deliverBrowserNotification(pending)) {
        pendingBrowserNotifications.current.delete(event.threadId);
      } else {
        pendingBrowserNotifications.current.set(event.threadId, pending);
      }
    },
    [deliverBrowserNotification, voiceReports],
  );
  return { notifyBrowserForEvent, flushPendingBrowserNotifications };
}

export type BrowserNotifications = ReturnType<typeof useBrowserNotifications>;
