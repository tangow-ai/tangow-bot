import type { HomeWidgetLibrary } from "@tangow/contracts";

export type HomeCard = HomeWidgetLibrary["widgets"][number];

/** The server orders shown cards first and assigns the default to the primary space.
 * Ideas are for an empty library, never for a filter that hid real cards. */
export function homeWidgetShelf(library: HomeWidgetLibrary | null | undefined, spaceId?: string) {
  if (!library?.primaryBot || !library.widgets.some((card) => card.isDefault)) return null;
  const available = library.widgets.filter(
    (card) => !card.isDefault || card.html !== null || card.shown,
  );
  const cards = available.filter((card) => !spaceId || card.spaceId === spaceId);
  return cards.length || !available.length ? { primary: library.primaryBot, cards } : null;
}

export function homeWidgetConversation(
  card: HomeCard,
  drawing: HomeCard["versions"][number] | undefined,
  edit: boolean,
  draft: () => string,
) {
  if (drawing && (!edit || drawing.editable)) {
    return {
      target: drawing,
      messageId: drawing.messageId,
      editWidget: edit ? drawing.artifactId : undefined,
    };
  }
  return (
    card.open && {
      target: card.open,
      messageId: undefined,
      editWidget: edit ? draft() : undefined,
    }
  );
}
