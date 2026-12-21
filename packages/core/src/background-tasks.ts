import type { BackgroundTask } from "@tangow/contracts";

/** The ring shows one digit, then "9+": it is a signal that something runs, not a counter. */
export function backgroundTaskCount(count: number): string {
  return count > 9 ? "9+" : String(count);
}

/**
 * Which displayed message each running task hangs under: the last bot message of the run that
 * started it. Tasks keep the list's order. A task whose parent message is not displayed is left
 * out, since the ring in the header already counts it.
 */
export function backgroundTasksByMessage(
  tasks: readonly BackgroundTask[],
  messages: readonly { id: string; role: string; runId?: string }[],
): ReadonlyMap<string, readonly BackgroundTask[]> {
  const lastOfRun = new Map<string, string>();
  for (const message of messages) {
    if (message.role === "bot" && message.runId) lastOfRun.set(message.runId, message.id);
  }
  const byMessage = new Map<string, BackgroundTask[]>();
  for (const task of tasks) {
    const messageId = lastOfRun.get(task.parentRunId);
    if (!messageId) continue;
    byMessage.set(messageId, [...(byMessage.get(messageId) ?? []), task]);
  }
  return byMessage;
}
