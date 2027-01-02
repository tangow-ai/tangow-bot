import type { ThreadSnapshot } from "@tangow/contracts";

export function activeThreadRuns(
  thread: Pick<ThreadSnapshot, "activeRuns" | "run"> | null,
): NonNullable<ThreadSnapshot["activeRuns"]> {
  return thread?.activeRuns ?? (thread?.run ? [thread.run] : []);
}
