export type BotListSection<T> = {
  key: string;
  title: string | null;
  bots: T[];
};

type Section = { id: string; name: string };
/** Only a group pins; a bot is never pinned within its space. */
type SectionedBot = { pinned?: boolean; sectionId: string | null };

export function groupBotsForSidebar<T extends SectionedBot>(
  bots: readonly T[],
  sections: readonly Section[],
): BotListSection<T>[] {
  const knownSectionIds = new Set(sections.map((section) => section.id));
  const pinned: T[] = [];
  const sectionMembers = new Map<string, T[]>();
  const unassigned: T[] = [];
  const grouped: BotListSection<T>[] = [];

  for (const bot of bots) {
    if (bot.pinned) {
      pinned.push(bot);
    } else if (bot.sectionId && knownSectionIds.has(bot.sectionId)) {
      const members = sectionMembers.get(bot.sectionId) ?? [];
      members.push(bot);
      sectionMembers.set(bot.sectionId, members);
    } else {
      unassigned.push(bot);
    }
  }

  if (pinned.length > 0) {
    grouped.push({ key: "pinned", title: "Pinned", bots: pinned });
  }
  for (const section of sections) {
    const members = sectionMembers.get(section.id) ?? [];
    if (members.length > 0) {
      grouped.push({ key: `section:${section.id}`, title: section.name, bots: members });
    }
  }
  if (unassigned.length > 0) {
    grouped.push({
      key: "unassigned",
      title: pinned.length > 0 || sections.length > 0 ? "Unassigned" : null,
      bots: unassigned,
    });
  }

  return grouped;
}

type ShelvedObject = { botId: string | null; groupId: string | null };
type ShelfSpace = {
  bots: readonly { id: string; sectionId: string | null }[];
  groups: readonly { id: string; sectionId: string | null }[];
  botSections: readonly Section[];
};

/**
 * The Library's shelves: one per section in Home's order, then one for everything outside a
 * section. A channel's object follows the channel's section, a bot thread's the bot's. Objects
 * keep their order within a shelf.
 */
export function groupLibraryShelves<T extends ShelvedObject>(
  objects: readonly T[],
  space: ShelfSpace,
): BotListSection<T>[] {
  const botSections = new Map(space.bots.map((bot) => [bot.id, bot.sectionId]));
  const groupSections = new Map(space.groups.map((group) => [group.id, group.sectionId]));
  const placed = objects.map((object) => ({
    object,
    sectionId:
      (object.groupId
        ? groupSections.get(object.groupId)
        : object.botId
          ? botSections.get(object.botId)
          : null) ?? null,
  }));
  return groupBotsForSidebar(placed, space.botSections).map((shelf) => ({
    ...shelf,
    bots: shelf.bots.map((entry) => entry.object),
  }));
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
