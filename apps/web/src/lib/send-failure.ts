import { getDebugMode } from "./debug-mode";
import { saveFailureReason } from "./save-store";

/**
 * What the composer says about a message that did not leave: the reason the server wrote for the
 * person, else `sentence`, followed by the technical text in debug mode only.
 */
export function sendFailureText(error: unknown, sentence: string): string {
  const reason = saveFailureReason(error);
  if (reason) return reason;
  const detail = error instanceof Error ? error.message : "";
  return detail && getDebugMode() ? `${sentence} (${detail})` : sentence;
}
