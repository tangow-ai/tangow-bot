import type { VoiceStatus } from "@tangow/contracts";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { rpc } from "./api";
import { requestVoice, takeVoiceRequest } from "./voice-request";

/** Back later than this after a sign-in, the person no longer expects the voice to start. */
const RETURN_LIMIT_MS = 5 * 60_000;

/**
 * What the voice's button does, undefined while it is not offered. Coming back from Settings reads
 * the status again: a press waits for it, and so does a voice whose service was just connected.
 */
export function useVoicePress({
  bot,
  voiceOn,
  blocked,
  start,
}: {
  /** The bot of the conversation, if its voice is the person's to open. */
  bot: { id: string; name: string } | undefined;
  /** Some voice is there. The status is read again once it has gone. */
  voiceOn: boolean;
  /** The bot works or waits on a card. */
  blocked: boolean;
  start: () => void;
}): (() => void) | undefined {
  const router = useRouter();
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [reading, setReading] = useState(false);
  const [waiting, setWaiting] = useState<"press" | "connected" | null>(null);

  useFocusEffect(
    useCallback(() => {
      const connected = takeVoiceRequest(bot?.id);
      if (!bot?.id || voiceOn) return;
      let current = true;
      setWaiting(connected ? "connected" : null);
      setReading(true);
      void rpc<VoiceStatus>("voice/status")
        .catch(() => null)
        .then((next) => {
          if (!current) return;
          if (next) setStatus(next);
          setReading(false);
        });
      return () => {
        current = false;
        setReading(false);
        setWaiting(null);
      };
    }, [bot?.id, voiceOn]),
  );

  const offered = bot && status && !voiceOn && !blocked;

  function open() {
    if (!offered) return;
    if (status.live) return start();
    requestVoice(bot.id);
    router.push({ pathname: "/voice-live", params: { name: bot.name } });
  }
  const latest = useRef(open);
  latest.current = open;

  // Leaving the app ends a press, even when its answer comes after the person is back.
  useEffect(() => {
    if (waiting !== "press") return;
    const left = AppState.addEventListener("change", (state) => {
      if (state !== "active") setWaiting(null);
    });
    return () => left.remove();
  }, [waiting]);

  useEffect(() => {
    if (!waiting || reading) return;
    const go = () => {
      setWaiting(null);
      if (waiting === "press" || status?.live) latest.current();
    };
    if (AppState.currentState === "active") return go();
    // The person left the app meanwhile: their press is over, their sign-in may just be finishing.
    if (waiting === "press") return setWaiting(null);
    const since = Date.now();
    const back = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      if (Date.now() - since < RETURN_LIMIT_MS) go();
      else setWaiting(null);
    });
    return () => back.remove();
  }, [waiting, reading]);

  if (!offered) return undefined;
  return () => (reading ? setWaiting("press") : open());
}
