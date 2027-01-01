import type { ThreadEntry } from "@tangow/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { rpc } from "../../lib/rpc";
import type { ThreadState } from "../../lib/thread-events";
import type { Voice } from "./use-voice";

const ACKNOWLEDGED_PREFIX = "tangow:voice-notice:";

function readAcknowledged(userId: string): string | null {
  try {
    return window.localStorage.getItem(`${ACKNOWLEDGED_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

function acknowledge(userId: string, service: string) {
  try {
    window.localStorage.setItem(`${ACKNOWLEDGED_PREFIX}${userId}`, service);
  } catch {
    // Ignore quota / private-mode failures; the line then shows again with the next voice.
  }
}

/** Narration between steps stays on screen: the voice skips it. */
function isSpokenReply(entry: ThreadEntry) {
  if (entry.type === "assistant.text") return !entry.payload.midTurn || entry.payload.toPerson;
  return entry.type === "bot.text" || entry.type === "assistant.ask";
}

function repliedAloud(entries: readonly ThreadEntry[], after: number) {
  const said = entries.find(
    (entry) => entry.seq > after && entry.type === "user.message" && entry.payload.voice,
  );
  return (
    said !== undefined && entries.some((entry) => entry.seq > said.seq && isSpokenReply(entry))
  );
}

/**
 * The company the voice goes through, shown until the bot answers aloud. A device remembers, per
 * person, only the last service acknowledged.
 */
export function useVoiceNotice({
  userId,
  voice: { live, voiceStatus },
  snapshot,
  historyPage,
}: {
  userId: string | undefined;
  voice: Pick<Voice, "live" | "voiceStatus">;
  snapshot: ThreadState | null;
  /** Changes when a jump replaces the entries shown. */
  historyPage: number;
}): string | undefined {
  const [notice, setNotice] = useState<{ service: string; company: string } | null>(null);
  const since = useRef<{ page: number; seq: number } | null>(null);
  const speaking = live !== null && live.phase !== "paused";
  const service = voiceStatus?.liveProvider;
  const entries = live && snapshot?.botId === live.bot?.id ? snapshot?.entries : undefined;
  const onScreen = speaking && !live.detached && notice !== null;

  useEffect(() => {
    if (!speaking || !userId || !service || readAcknowledged(userId) === service) return;
    let current = true;
    void rpc.voice
      .catalog()
      .then((catalog) => {
        const voice = catalog.find(({ id }) => id === service)?.live;
        if (current && voice) setNotice({ service, company: voice.company ?? voice.name });
      })
      .catch(() => undefined);
    return () => {
      current = false;
      setNotice(null);
    };
  }, [speaking]);

  useLayoutEffect(() => {
    // Only an exchange that comes while the line is on screen proves that it could be read.
    if (!onScreen || !entries) {
      since.current = null;
      return;
    }
    if (since.current?.page !== historyPage)
      since.current = { page: historyPage, seq: entries.at(-1)?.seq ?? -1 };
    if (!userId || !repliedAloud(entries, since.current.seq)) return;
    acknowledge(userId, notice.service);
    setNotice(null);
  }, [onScreen, entries, historyPage, notice, userId]);

  return speaking && entries ? notice?.company : undefined;
}
