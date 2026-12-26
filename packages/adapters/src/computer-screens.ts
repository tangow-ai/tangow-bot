import type { AdapterContext } from "@tangow/adapter-kit";

export const COMPUTER_SCREEN_UNAVAILABLE =
  "The computer screen is temporarily busy. Retry in a moment. File and shell tools still work.";

export class ComputerScreenUnavailableError extends Error {
  constructor(message = COMPUTER_SCREEN_UNAVAILABLE) {
    super(message);
    this.name = "ComputerScreenUnavailableError";
  }
}

/** A screen, and the browser profile on it, belong to the bot, or to one member's runs of it. */
export function screenSessionKey(context: AdapterContext): string {
  if (!context.botId) return "default";
  return context.memberId ? `${context.botId}:${context.memberId}` : context.botId;
}

export function isComputerScreenUnavailable(error: unknown): error is Error {
  return (
    error instanceof ComputerScreenUnavailableError ||
    (error instanceof Error && /cannot allocate another screen/i.test(error.message))
  );
}

export async function withComputerScreenAvailability<T>(
  work: () => Promise<T>,
): Promise<T | { error: string }> {
  try {
    return await work();
  } catch (error) {
    if (isComputerScreenUnavailable(error)) return { error: error.message };
    throw error;
  }
}
