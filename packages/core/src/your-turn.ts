import type { PendingItem, Space } from "@tangow/contracts";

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
