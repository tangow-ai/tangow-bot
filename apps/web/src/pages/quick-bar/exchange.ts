import type { ThreadRow } from "@tangow/core";

/** The rows the bar shows: those that were not in the thread when it opened. */
export function rowsSinceOpened(
  rows: readonly ThreadRow[],
  opened: ReadonlySet<string> | null,
): ThreadRow[] {
  return opened === null ? [] : rows.filter((row) => !opened.has(row.item.id));
}

/** Opening the bar again starts a new exchange, unless the last one is still running. */
export function reopened(
  rows: readonly ThreadRow[],
  opened: ReadonlySet<string> | null,
  running: boolean,
): ReadonlySet<string> {
  return running && opened !== null ? opened : new Set(rows.map((row) => row.item.id));
}
