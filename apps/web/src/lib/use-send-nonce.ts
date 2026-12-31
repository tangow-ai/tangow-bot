import type { ThreadEntry } from "@tangow/contracts";
import { useCallback, useEffect, useRef } from "react";

/** A cut connection can hang without ever failing: past this, as on iPhone, a send has failed. */
export function sendDeadline(): AbortSignal {
  return AbortSignal.timeout(SEND_TIMEOUT_MS);
}
const SEND_TIMEOUT_MS = 8_000;

/** The same, plus the time a line too slow to be usable, 30 KB a second, would take. */
export function uploadDeadline(file: File): AbortSignal {
  return AbortSignal.timeout(SEND_TIMEOUT_MS + Math.ceil(file.size / 30));
}

export function newClientNonce(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The nonce of a message being sent. One that failed may still have arrived, so sending it again
 * unchanged keeps its nonce and the server does not post it twice. Once the thread shows it, the
 * same words are a new message.
 */
export function useSendNonce(entries: ThreadEntry[] | undefined) {
  const pending = useRef<{ key: string; nonce: string } | null>(null);
  useEffect(() => {
    const nonce = pending.current?.nonce;
    if (!nonce) return;
    const arrived = entries?.some(
      (entry) => entry.type === "user.message" && entry.payload.clientNonce === nonce,
    );
    if (arrived) pending.current = null;
  }, [entries]);
  /** `message` is everything the person can change before sending again. */
  const nonceFor = useCallback((message: unknown) => {
    const key = JSON.stringify(message);
    if (pending.current?.key !== key) pending.current = { key, nonce: newClientNonce() };
    return pending.current.nonce;
  }, []);
  const settle = useCallback(() => {
    pending.current = null;
  }, []);
  /** For a send that failed: rethrows, unless the thread shows the message and only its answer was lost. */
  const unlessArrived = useCallback((error: unknown): { runId?: string; taskId?: string } => {
    if (pending.current) throw error;
    return {};
  }, []);
  return { nonceFor, settle, unlessArrived };
}
