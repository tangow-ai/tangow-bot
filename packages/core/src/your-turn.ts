import type { PendingItem, Space } from "@tangow/contracts";

export type YourTurnItem = PendingItem & { spaceId: string; spaceName: string };

/** Every space's cards in one queue: the bot that has waited longest leads. */
export function yourTurnItems(
  spaces: readonly Pick<Space, "id" | "name" | "pending">[],
): YourTurnItem[] {
  return spaces
    .flatMap((space) =>
      space.pending.map((item) => ({ ...item, spaceId: space.id, spaceName: space.name })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
