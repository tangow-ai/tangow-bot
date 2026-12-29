import type { YourTurnItem } from "@tangow/core";

export type Phase = "answered" | "folding" | "gone";
export type Answered = { item: YourTurnItem; phase: Phase };

/**
 * What the feed shows: the listed cards, each replaced by its answered version, minus those already
 * folded away, plus answered cards the server no longer lists, oldest first.
 */
export function visibleItems(
  items: readonly YourTurnItem[],
  done: ReadonlyMap<string, Answered>,
): YourTurnItem[] {
  const listed = new Set(items.map((item) => item.entryId));
  const shown = items.flatMap((item) => {
    const entry = done.get(item.entryId);
    if (entry?.phase === "gone") return [];
    return [entry?.item ?? item];
  });
  const unlisted = [...done.values()]
    .filter(({ item, phase }) => phase !== "gone" && !listed.has(item.entryId))
    .map(({ item }) => item);
  if (unlisted.length === 0) return shown;
  return [...shown, ...unlisted].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
