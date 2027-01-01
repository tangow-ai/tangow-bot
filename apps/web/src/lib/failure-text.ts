import { getDebugMode } from "./debug-mode";
import { saveFailureReason } from "./save-store";

/** A refusal the app words itself, already in the person's language. */
export class ExplainedError extends Error {}

/**
 * What a person reads when something failed: the reason the server or the app wrote for them, else
 * `sentence`, followed by the technical text in debug mode only.
 */
export function failureText(error: unknown, sentence: string): string {
  const reason = error instanceof ExplainedError ? error.message : saveFailureReason(error);
  if (reason) return reason;
  const detail = error instanceof Error ? error.message : "";
  return detail && getDebugMode() ? `${sentence} (${detail})` : sentence;
}
