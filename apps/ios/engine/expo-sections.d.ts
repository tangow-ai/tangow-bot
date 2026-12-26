declare module "expo-sections" {
  type Item = import("@tangow/core").InboxSpaceItem;
  type Drop =
    | { type: "sections"; sectionIds: string[]; directMessagesAt?: number }
    | { type: "chat"; kind: "bot" | "group"; id: string; sectionId: string | null };
  export function organizeDrop(items: Item[], from: number[], to: number): Drop | null;
  export function applyDrop<T>(state: T, drop: Drop): T;
}
declare module "expo-all-spaces" {
  export const ALL_SPACES_VIEW_KEY: string;
  export function spaceFoldKey(id: string): string;
  export function spaceFold(
    space: Pick<import("@tangow/core").InboxSpace, "id" | "bots" | "groups">,
    collapsed: ReadonlySet<string>,
    primary?: string | null,
  ): { folded: boolean; news: boolean };
}
