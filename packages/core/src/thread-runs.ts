export function activeThreadRuns<T extends { id: string; status: string }>(
  thread: { activeRuns?: T[]; run: T | null } | null,
): T[] {
  return thread?.activeRuns ?? (thread?.run ? [thread.run] : []);
}
