import { DIRECT_MESSAGES_SLOT } from "@tangow/core";

/** SwiftUI `onMove` semantics: `destination` indexes the list before the moved rows leave it. */
export function moveItems<T>(
  items: readonly T[],
  sourceIndices: number[],
  destination: number,
): T[] {
  const moved = [...sourceIndices]
    .sort((a, b) => a - b)
    .flatMap((index) => (index in items ? [items[index] as T] : []));
  const kept = items.filter((_, index) => !sourceIndices.includes(index));
  const before = sourceIndices.filter((index) => index < destination).length;
  kept.splice(destination - before, 0, ...moved);
  return kept;
}

/**
 * A move on the Sections screen as the server saves it: the sections in their new order, and
 * where Direct messages now sits when the list shows it (a server older than this app does not).
 */
export function movedSectionOrder(
  slots: readonly string[],
  sourceIndices: number[],
  destination: number,
): { sectionIds: string[]; directMessagesAt?: number } {
  const next = moveItems(slots, sourceIndices, destination);
  const sectionIds = next.filter((slot) => slot !== DIRECT_MESSAGES_SLOT);
  const directMessagesAt = next.indexOf(DIRECT_MESSAGES_SLOT);
  return directMessagesAt < 0 ? { sectionIds } : { sectionIds, directMessagesAt };
}
