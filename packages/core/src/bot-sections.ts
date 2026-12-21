export type BotListSection<T> = {
  key: string;
  title: string | null;
  bots: T[];
};

type Section = { id: string; name: string };
/** Only a group pins; a bot is never pinned within its space. */
type SectionedBot = { pinned?: boolean; sectionId: string | null };

/**
 * A direct chat (`isDirect`) sits in the section it was moved to, after that section's
 * channels, or else in the "Direct messages" group (key `bots`); it never pins. That group
 * comes after `directMessages.position` sections, or last; hiding it needs a drawn
 * section to show it again from.
 */
export function groupBotsForSidebar<T extends SectionedBot>(
  bots: readonly T[],
  sections: readonly Section[],
  isDirect: (item: T) => boolean,
  options: {
    keepEmpty?: boolean;
    directMessages?: { position: number | null; hidden: boolean };
  } = {},
): BotListSection<T>[] {
  const knownSectionIds = new Set(sections.map((section) => section.id));
  const pinned: T[] = [];
  const sectionMembers = new Map<string, T[]>();
  const unassigned: T[] = [];
  const direct: T[] = [];
  const grouped: BotListSection<T>[] = [];

  for (const bot of bots) {
    const inSection = Boolean(bot.sectionId && knownSectionIds.has(bot.sectionId));
    if (isDirect(bot) && !inSection) {
      direct.push(bot);
    } else if (bot.pinned && !isDirect(bot)) {
      pinned.push(bot);
    } else if (inSection) {
      const members = sectionMembers.get(bot.sectionId!) ?? [];
      members.push(bot);
      sectionMembers.set(bot.sectionId!, members);
    } else {
      unassigned.push(bot);
    }
  }

  if (pinned.length > 0) {
    grouped.push({ key: "pinned", title: "Pinned", bots: pinned });
  }
  const placement = options.directMessages;
  const sectionShown = options.keepEmpty ? sections.length > 0 : sectionMembers.size > 0;
  const directGroup: BotListSection<T> | null =
    direct.length > 0 && !(placement?.hidden && sectionShown)
      ? { key: "bots", title: "Direct messages", bots: direct }
      : null;
  const directAt = placement?.position ?? sections.length;
  for (const [index, section] of sections.entries()) {
    if (directGroup && index === directAt) grouped.push(directGroup);
    const members = sectionMembers.get(section.id) ?? [];
    if (members.length > 0 || options.keepEmpty) {
      grouped.push({
        key: `section:${section.id}`,
        title: section.name,
        bots: [...members.filter((item) => !isDirect(item)), ...members.filter(isDirect)],
      });
    }
  }
  if (unassigned.length > 0) {
    grouped.push({
      key: "unassigned",
      title: pinned.length > 0 || sections.length > 0 || direct.length > 0 ? "Unassigned" : null,
      bots: unassigned,
    });
  }
  if (directGroup && directAt >= sections.length) grouped.push(directGroup);

  return grouped;
}

type ShelvedObject = { botId: string | null; groupId: string | null };
type ShelfSpace = {
  groups: readonly { id: string; sectionId: string | null }[];
  botSections: readonly Section[];
};

/** A Library shelf: `title` is a section's own name; "Other" and "Bots" are worded by the clients, and `titled` says whether its heading shows. */
export type LibraryShelf<T> = { key: string; title: string | null; titled: boolean; bots: T[] };

/**
 * The Library's shelves, as Home lists the space: a shelf per section in Home's order for what
 * its channels hold, then "Other" for channels outside a section, then "Bots" for what bots
 * handed over in their own conversations. Objects keep their order within a shelf.
 */
export function groupLibraryShelves<T extends ShelvedObject>(
  objects: readonly T[],
  space: ShelfSpace,
): LibraryShelf<T>[] {
  const groupSections = new Map(space.groups.map((group) => [group.id, group.sectionId]));
  const known = new Set(space.botSections.map((section) => section.id));
  const bySection = new Map<string, T[]>();
  const other: T[] = [];
  const bots: T[] = [];
  for (const object of objects) {
    const sectionId = object.groupId ? groupSections.get(object.groupId) : null;
    if (sectionId && known.has(sectionId)) {
      bySection.set(sectionId, [...(bySection.get(sectionId) ?? []), object]);
    } else if (!object.groupId && object.botId) {
      bots.push(object);
    } else {
      other.push(object);
    }
  }
  const shelves: LibraryShelf<T>[] = space.botSections.flatMap((section) => {
    const members = bySection.get(section.id);
    return members
      ? [{ key: `section:${section.id}`, title: section.name, titled: true, bots: members }]
      : [];
  });
  // Alone, the unassigned shelf needs no title.
  if (other.length > 0) {
    shelves.push({
      key: "unassigned",
      title: null,
      titled: shelves.length > 0 || bots.length > 0,
      bots: other,
    });
  }
  if (bots.length > 0) shelves.push({ key: "bots", title: null, titled: true, bots });
  return shelves;
}

export function reorderBotTo<T extends { id: string }>(
  bots: readonly T[],
  sourceId: string,
  targetId: string,
): readonly T[] {
  const sourceIndex = bots.findIndex((bot) => bot.id === sourceId);
  const targetIndex = bots.findIndex((bot) => bot.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return bots;
  const reordered = [...bots];
  const [source] = reordered.splice(sourceIndex, 1);
  if (!source) return bots;
  reordered.splice(targetIndex, 0, source);
  return reordered;
}

/** "Direct messages" among a space's sections, where it has no id of its own. */
export const DIRECT_MESSAGES_SLOT = "direct-messages";

/** A space's sections in their order, with "Direct messages" at its place among them. */
export function sectionSlots(
  sections: readonly { id: string }[],
  directMessages: { position: number | null } | undefined,
): string[] {
  const slots = sections.map((section) => section.id);
  slots.splice(
    Math.min(directMessages?.position ?? slots.length, slots.length),
    0,
    DIRECT_MESSAGES_SLOT,
  );
  return slots;
}

/**
 * What `botSections.reorder` takes once `source` (a section id or the Direct messages slot)
 * moves to `target`'s place, or `null` when nothing moves.
 */
export function moveSection(
  slots: readonly string[],
  source: string,
  target: string,
): { sectionIds: string[]; directMessagesAt: number } | null {
  const moved = reorderBotTo(
    slots.map((id) => ({ id })),
    source,
    target,
  ).map((slot) => slot.id);
  if (moved.every((id, index) => id === slots[index])) return null;
  return {
    sectionIds: moved.filter((id) => id !== DIRECT_MESSAGES_SLOT),
    directMessagesAt: moved.indexOf(DIRECT_MESSAGES_SLOT),
  };
}

export type DropTarget =
  | { kind: "section"; sectionId: string }
  | { kind: "direct" }
  | { kind: "unassigned" }
  | { kind: "pinned" };

/**
 * Where dropping a bot or a channel on a sidebar group moves it: the section it lands
 * in (`null` clears it), or `null` when the group refuses it. Direct messages hold bots
 * only, Unassigned holds channels only, Pinned is never a target.
 */
export function dropTarget(
  item: "bot" | "group",
  target: DropTarget,
): { sectionId: string | null } | null {
  switch (target.kind) {
    case "section":
      return { sectionId: target.sectionId };
    case "direct":
      return item === "bot" ? { sectionId: null } : null;
    case "unassigned":
      return item === "group" ? { sectionId: null } : null;
    case "pinned":
      return null;
  }
}
