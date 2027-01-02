import type { ThreadEntry } from "@tangow/contracts";
import { repliedAloud } from "@tangow/core";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useVoiceService } from "./phone-voice";
import * as SecureStore from "./session-store";
import type { VoiceService } from "./voice-live";

const ACKNOWLEDGED_PREFIX = "tangow.voice-notice.";

/**
 * The company the voice goes through, shown until the bot answers aloud. A phone remembers, per
 * person, only the last service acknowledged.
 */
export function useVoiceNotice({
  botId,
  userId,
  entries,
  atEnd,
}: {
  botId: string | undefined;
  userId: string | undefined;
  entries: readonly ThreadEntry[] | undefined;
  /** The end of the conversation is shown, rather than a page around an older message. */
  atEnd: boolean;
}): string | undefined {
  const service = useVoiceService(botId);
  const [notice, setNotice] = useState<VoiceService | null>(null);
  const since = useRef<number | null>(null);
  const latest = useRef(entries);
  latest.current = entries;
  const onScreen = atEnd && notice !== null;

  useEffect(() => {
    if (!service || !userId) return;
    let current = true;
    void SecureStore.getItemAsync(ACKNOWLEDGED_PREFIX + userId)
      .catch(() => null)
      .then((acknowledged) => {
        if (current && acknowledged !== service.id) setNotice(service);
      });
    return () => {
      current = false;
      setNotice(null);
    };
  }, [service, userId]);

  // Only an exchange that comes while the line is on screen proves that it could be read.
  useFocusEffect(
    useCallback(() => {
      if (!onScreen) return;
      since.current = latest.current?.at(-1)?.seq ?? -1;
      return () => {
        since.current = null;
      };
    }, [onScreen]),
  );

  useEffect(() => {
    if (!entries || !notice || !userId || since.current === null) return;
    if (!repliedAloud(entries, since.current)) return;
    // Unreadable or full storage only shows the line again with the next voice.
    void SecureStore.setItemAsync(ACKNOWLEDGED_PREFIX + userId, notice.id).catch(() => undefined);
    setNotice(null);
  }, [entries, notice, userId]);

  return notice?.company;
}
