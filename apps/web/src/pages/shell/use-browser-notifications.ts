import type { Bot, ProductEvent } from "@tangow/contracts";
import { botWordsOf, isSecretAskBlock } from "@tangow/core";
import type { RefObject } from "react";
import { useCallback, useRef } from "react";
import {
  deliverBrowserNotification as deliverNativeBrowserNotification,
  shouldNotifyBrowser,
} from "../../lib/browser-notifications";
import type { LiveVoice } from "./use-voice";

type PendingBrowserNotification = {
  event: ProductEvent;
  botId: string;
  botName: string;
  groupNotification: boolean;
};

/** The voice whose reports replace desktop notifications: none while it opens or is paused, and a
    silent one only while its card floats over the other apps and no secret is awaited: its card
    then hides what it says. */
export function reportingVoice(
  live: Pick<LiveVoice, "phase" | "silent" | "reports" | "microphone"> | null,
  afloat: boolean,
) {
  if (live?.phase !== "on") return undefined;
  if (live.silent && (!afloat || live.microphone === "held")) return undefined;
  return { silent: live.silent, reports: live.reports };
}

/**
 * Notifies the browser when a run the person is not watching finishes, and
 * holds notifications back until the permission prompt is answered.
 */
export function useBrowserNotifications(
  botsRef: RefObject<Bot[]>,
  voiceRef: RefObject<ReturnType<typeof reportingVoice>>,
) {
  const voiceReports = useCallback((event: ProductEvent): boolean => {
    const voice = voiceRef.current;
    const words = botWordsOf(event);
    const runId = words[0]?.runId ?? event.runId;
    if (!voice || !runId || !voice.reports.has(runId)) return false;
    return !(
      voice.silent &&
      words.some((said) => said.type === "assistant.ask" && isSecretAskBlock(said.payload.block))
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
      if (voiceReports(event)) return;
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
