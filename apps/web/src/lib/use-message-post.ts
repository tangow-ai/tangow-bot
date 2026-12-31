import { useCallback, useRef } from "react";
import { rpc } from "./rpc";

/** A cut connection can hang without ever failing: past this, as on iPhone, the send has failed. */
export const SEND_TIMEOUT_MS = 8_000;
/** A file may be large and its line slow. */
export const UPLOAD_TIMEOUT_MS = 60_000;

type Message = Omit<Parameters<typeof rpc.threads.send>[0], "clientNonce">;

export function newClientNonce(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Posts a message, or fails after `SEND_TIMEOUT_MS`. A message without an answer may still have
 * arrived, so the same one sent again keeps its nonce and the server does not post it twice.
 */
export function useMessagePost() {
  const unanswered = useRef<{ key: string; clientNonce: string } | null>(null);
  /** `uploads` names the files as picked: sending them again gives them new artifact ids. */
  return useCallback(async (message: Message, uploads: string[] = []) => {
    const { botId, groupId, text, replyToMessageId } = message;
    const key = JSON.stringify([botId, groupId, text, replyToMessageId, uploads]);
    if (unanswered.current?.key !== key) {
      unanswered.current = { key, clientNonce: newClientNonce() };
    }
    const { clientNonce } = unanswered.current;
    const sent = await rpc.threads.send(
      { ...message, clientNonce },
      { signal: AbortSignal.timeout(SEND_TIMEOUT_MS) },
    );
    unanswered.current = null;
    return sent;
  }, []);
}
