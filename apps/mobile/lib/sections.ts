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

/** A chat row's bot or channel id. */
export function chatId(
  item: { type: "bot"; bot: { id: string } } | { type: "group"; group: { id: string } },
) {
  return item.type === "bot" ? item.bot.id : item.group.id;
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
  return { kind: moved.type, id: chatId(moved), sectionId: place.sectionId };
}

/**
 * Organize while a heading is held: that section's chats fold into it, so it moves with them.
 * `carried` counts them; every other row stays, so the held heading keeps its place.
 */
export function foldSection(
  items: readonly InboxSpaceItem[],
  heldKey: string | null,
): { items: InboxSpaceItem[]; carried: number } {
  let under: string | undefined;
  let carried = 0;
  const kept = items.filter((item) => {
    if (item.type === "heading") under = item.key;
    const hidden = heldKey !== null && item.type !== "heading" && under === heldKey;
    if (hidden) carried += 1;
    return !hidden;
  });
  return { items: kept, carried };
}

function slotOf(item: InboxSpaceItem): string[] {
  if (item.type !== "heading") return [];
  if (item.section.zone === "bots") return [DIRECT_MESSAGES_SLOT];
  return item.section.zone === "named" && item.section.id ? [item.section.id] : [];
}

/**
 * A drop on the one-list Organize screen as the server saves it. A heading carries its section,
 * which lands after the last heading above where it was dropped; a chat goes to the section of the
 * nearest heading above. `null` when nothing changes or the drop is refused.
 */
export function organizeDrop(
  items: readonly InboxSpaceItem[],
  sourceIndices: number[],
  destination: number,
):
  | { type: "sections"; sectionIds: string[]; directMessagesAt?: number }
  | ({ type: "chat" } & NonNullable<ReturnType<typeof organizeMove>>)
  | null {
  const from = sourceIndices[0] ?? -1;
  const moved = items[from];
  if (!moved) return null;
  if (moved.type !== "heading") {
    const move = organizeMove(items, [from], destination);
    return move ? { type: "chat", ...move } : null;
  }
  const before = items.flatMap(slotOf);
  let after = moveItems(items, [from], destination).flatMap(slotOf);
  // Direct messages drawn after Other keeps that place: a section dropped under its chats becomes
  // the last section instead of pulling Direct messages above Other.
  const afterOther = items.some(
    (item) => item.type === "heading" && item.section.zone === "unassigned",
  );
  if (moved.section.zone === "named" && afterOther && before.at(-1) === DIRECT_MESSAGES_SLOT) {
    after = [...after.filter((slot) => slot !== DIRECT_MESSAGES_SLOT), DIRECT_MESSAGES_SLOT];
  }
  if (after.join() === before.join()) return null;
  const sectionIds = after.filter((slot) => slot !== DIRECT_MESSAGES_SLOT);
  const directMessagesAt = after.indexOf(DIRECT_MESSAGES_SLOT);
  return directMessagesAt < 0
    ? { type: "sections", sectionIds }
    : { type: "sections", sectionIds, directMessagesAt };
}
