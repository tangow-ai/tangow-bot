import { useEffect } from "react";

export type VoiceRequest = { bot: { id: string; name: string }; connected: boolean };

/** Only the person's own connection, made in this page, sets `connected`: nothing else starts a voice. */
export function useRequestedVoice({
  request,
  botId,
  canOpen,
  onStart,
  onDrop,
}: {
  request: VoiceRequest | null;
  botId: string | undefined;
  canOpen: boolean;
  onStart: () => void;
  onDrop: () => void;
}) {
  useEffect(() => {
    if (!request) return;
    if (request.bot.id !== botId) return onDrop();
    if (!request.connected) return;
    if (!canOpen) return onDrop();
    return whenPresent(onStart);
  }, [request, botId, canOpen]);
}

/** A sign-in can finish while the person is still away: never open the microphone then. */
function whenPresent(start: () => void) {
  function check() {
    if (document.visibilityState !== "visible" || !document.hasFocus()) return;
    stop();
    start();
  }
  function stop() {
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
  }
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  check();
  return stop;
}
