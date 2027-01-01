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

type SendAttempt = { key: string; nonce: string; arrived: boolean };

/**
 * One message being sent, and its nonce. A send that failed may still have arrived, so sending the
 * message again unchanged is the same attempt and the server does not post it twice. Once the
 * thread shows it, the same words are a new message.
 */
export function useSendAttempt(entries: ThreadEntry[] | undefined) {
  const pending = useRef<SendAttempt | null>(null);
  useEffect(() => {
    const attempt = pending.current;
    if (!attempt) return;
    attempt.arrived = !!entries?.some(
      (entry) => entry.type === "user.message" && entry.payload.clientNonce === attempt.nonce,
    );
    if (attempt.arrived) pending.current = null;
  }, [entries]);
  /** `message` is everything the person can change before sending again. */
  const attemptFor = useCallback((message: unknown): SendAttempt => {
    const key = JSON.stringify(message);
    if (pending.current?.key !== key) {
      pending.current = { key, nonce: newClientNonce(), arrived: false };
    }
    return pending.current;
  }, []);
  /** Sending the same words after this is a new message. */
  const settle = useCallback((attempt: SendAttempt) => {
    if (pending.current === attempt) pending.current = null;
  }, []);
  return { attemptFor, settle };
}

/** For a send that failed: rethrows, unless the thread shows the message and only its answer was lost. */
export function unlessArrived(attempt: SendAttempt) {
  return (error: unknown): { runId?: string; taskId?: string } => {
    if (attempt.arrived) return {};
    throw error;
  };
}
