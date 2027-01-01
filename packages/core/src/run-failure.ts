import type { RunFailureKind, RunStatus } from "@tangow/contracts";
import {
  CLAUDE_AUTO_REQUIRES_DECISION,
  CLAUDE_SIGN_IN_REQUIRED,
  CODEX_SIGN_IN_REQUIRED,
} from "@tangow/contracts";

export const MISSING_MODEL_MESSAGE = "Connect a model in Settings before running bots.";
export const STORED_MODEL_UNAVAILABLE_MESSAGE =
  "This run's model connection is no longer available. Reconnect it in Settings and retry.";
export const MODEL_PROVIDER_NOT_CONNECTED_MESSAGE = "Connect that model provider first";
export const UNKNOWN_MODEL_MESSAGE = "Unknown model for that provider";

const MISSING_MODEL_ERRORS: ReadonlySet<string> = new Set([
  MISSING_MODEL_MESSAGE,
  STORED_MODEL_UNAVAILABLE_MESSAGE,
  MODEL_PROVIDER_NOT_CONNECTED_MESSAGE,
  // Said both when the account was never connected and when it signed out.
  CLAUDE_SIGN_IN_REQUIRED,
  CODEX_SIGN_IN_REQUIRED,
]);

const SETUP_PREFIX = /^Run setup failed(?: after \d+ attempts)?: /;

const SIGN_IN_ERROR =
  /^401\b|^[\w .-]+ API error \(401\)|incorrect api key|api key not valid|^Subscription (?:refresh|sign-in)|sign in again|(?:OAuth|token) refresh (?:request )?failed|invalid.{0,20}api.?key/i;

// A spent plan or balance, which waiting a minute does not refill. A bare 429 stays a provider fault,
// and so does a per-minute quota, which Gemini words like a spent one but says when to retry.
const LIMIT_ERROR =
  /^402\b|\(402\)|usage limit|spend limit|out of (?:extra usage|credits?)|credit balance|insufficient_quota|exceeded your current quota(?![\s\S]*retry in)|^Server requested \d{4,}s retry delay/i;

const UNAVAILABLE_ERROR =
  /^The Decision Model could not choose|model is not supported|^Unknown model |model_not_found|not_found_error.{0,40}"model:/i;

const COMPUTER_ERROR = /computer|Box API|sandbox|takeover/i;

// A provider SDK leads its message with the HTTP status; anywhere else a status could be a tool's.
const PROVIDER_ERROR =
  /^(?:403|429|5\d\d)\b|rate.?limit|too many requests|overloaded|quota|billing|context (?:length|window)|OpenCode/i;

/** Only a failed run has a failure kind. Unrecognised text is `other`, never guessed as a provider fault. */
export function classifyRunFailure(
  status: RunStatus,
  error: string | null | undefined,
): RunFailureKind | null {
  if (status !== "failed") return null;
  const text = error?.trim().replace(SETUP_PREFIX, "");
  if (!text) return "other";
  if (MISSING_MODEL_ERRORS.has(text)) return "missing_model";
  if (SIGN_IN_ERROR.test(text)) return "model_sign_in";
  if (LIMIT_ERROR.test(text)) return "model_limit";
  if (
    text === UNKNOWN_MODEL_MESSAGE ||
    text === CLAUDE_AUTO_REQUIRES_DECISION ||
    UNAVAILABLE_ERROR.test(text)
  )
    return "model_unavailable";
  if (COMPUTER_ERROR.test(text)) return "computer";
  if (PROVIDER_ERROR.test(text)) return "provider";
  return "other";
}
