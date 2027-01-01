import { getDebugMode } from "./debug-mode";
import { saveFailureReason } from "./save-store";

/**
 * What a person reads when something failed: the reason the server wrote for them, else
 * `sentence`, followed by the technical text in debug mode only.
 */
export function failureText(error: unknown, sentence: string): string {
  const reason = saveFailureReason(error);
  if (reason) return reason;
  const detail = error instanceof Error ? error.message : "";
  return detail && getDebugMode() ? `${sentence} (${detail})` : sentence;
}
