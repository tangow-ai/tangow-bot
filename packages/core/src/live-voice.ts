export const LIVE_VOICE_HEARTBEAT_MS = 10_000;
export const LIVE_VOICE_SIGNAL_TIMEOUT_MS = 3 * LIVE_VOICE_HEARTBEAT_MS;
export const LIVE_VOICE_MAX_DURATION_MS = 30 * 60_000;

export function startLiveVoiceDeadline(disconnect: () => void) {
  const startedAt = performance.now();
  const limit = startedAt + LIVE_VOICE_MAX_DURATION_MS;
  let expiresAt = startedAt + LIVE_VOICE_SIGNAL_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(
    expire,
    LIVE_VOICE_SIGNAL_TIMEOUT_MS,
  );

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }

  function expire() {
    cancel();
    disconnect();
  }

  function heartbeat() {
    if (timer === undefined) return;
    const now = performance.now();
    if (now >= expiresAt) return expire();
    clearTimeout(timer);
    expiresAt = Math.min(now + LIVE_VOICE_SIGNAL_TIMEOUT_MS, limit);
    timer = setTimeout(expire, expiresAt - now);
  }

  return { heartbeat, cancel };
}
