import type { AskDraftEdits, PendingItem, Space } from "@tangow/contracts";

export type YourTurnItem = PendingItem & { spaceId: string; spaceName: string };

/** Every space's cards in one queue: the bot that has waited longest leads. */
export function yourTurnItems(
  spaces: readonly (Pick<Space, "id" | "name"> & { pending?: Space["pending"] })[],
): YourTurnItem[] {
  return spaces
    .flatMap(({ id, name, pending = [] }) =>
      pending.map((item) => ({ ...item, spaceId: id, spaceName: name })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * A draft card as Send left it: the server writes the person's edits into the draft, so the card
 * Your turn keeps a moment after the answer shows them too, not the bot's first version.
 */
export function withDraftEdits(card: PendingItem["card"], edits?: object): PendingItem["card"] {
  if (!card.draft || !edits) return card;
  // Only a draft's own edits are ever sent with a draft card.
  const { text, recipients, subject } = edits as AskDraftEdits;
  return {
    ...card,
    draft: {
      ...card.draft,
      body: text ?? card.draft.body,
      recipients: recipients ?? card.draft.recipients,
      subject: subject ?? card.draft.subject,
    },
  };
}
