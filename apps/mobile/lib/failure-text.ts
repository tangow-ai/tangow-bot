import { getDebugMode } from "./debug-mode";
import { serverMessage } from "./server-error";

/**
 * What a person reads when something failed: the reason written for them, else `sentence`,
 * followed by the technical text in debug mode only.
 */
export function failureText(error: unknown, sentence: string): string {
  const reason = serverMessage(error);
  if (reason) return reason;
  const detail = error instanceof Error ? error.message : "";
  return detail && getDebugMode() ? `${sentence} (${detail})` : sentence;
}
