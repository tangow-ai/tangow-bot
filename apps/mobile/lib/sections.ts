import type { DropTarget } from "@tangow/core";
import { DIRECT_MESSAGES_SLOT, dropTarget } from "@tangow/core";
import type { InboxSpaceItem } from "./inbox-spaces";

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

function headingAbove(items: readonly InboxSpaceItem[], index: number) {
  for (let at = index - 1; at >= 0; at--) {
    const item = items[at];
    if (item?.type === "heading") return item;
  }
  return undefined;
}

/**
 * A chat dragged on the Organize list as the server saves it: the section of the nearest heading
 * above where it lands, or `null` when it stays under its heading or that heading refuses it.
 */
export function organizeMove(
  items: readonly InboxSpaceItem[],
  sourceIndices: number[],
  destination: number,
): { kind: "bot" | "group"; id: string; sectionId: string | null } | null {
  const from = sourceIndices[0] ?? -1;
  const moved = items[from];
  if (!moved || moved.type === "heading") return null;
  const next = moveItems(items, [from], destination);
  const before = headingAbove(items, from);
  const after = headingAbove(next, next.indexOf(moved));
  if (!after || after.key === before?.key) return null;
  const { zone, id: sectionId } = after.section;
  const target: DropTarget =
    zone === "named" && sectionId
      ? { kind: "section", sectionId }
      : { kind: zone === "bots" ? "direct" : zone === "unassigned" ? "unassigned" : "pinned" };
  const place = dropTarget(moved.type, target);
  if (!place) return null;
  const id = moved.type === "bot" ? moved.bot.id : moved.group.id;
  return { kind: moved.type, id, sectionId: place.sectionId };
}
