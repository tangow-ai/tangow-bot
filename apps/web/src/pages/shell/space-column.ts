import type { SidebarChat, SidebarGroup } from "./layout";

const pathOf = ({ kind, chat }: SidebarChat) =>
  kind === "group" ? `/app/g/${chat.id}` : `/app/${chat.id}`;

/** What the Home column shows: the active space's sections, whatever the roster holds. */
export function columnGroups(groups: SidebarGroup[], spaceId: string | undefined): SidebarGroup[] {
  return spaceId ? groups.filter((group) => group.spaceId === spaceId) : groups;
}

/** The routes of one space's conversations, in the column's order. */
export function spaceChatPaths(groups: SidebarGroup[], spaceId: string | undefined): string[] {
  return columnGroups(groups, spaceId).flatMap((group) => group.bots.map(pathOf));
}

/** The space whose list holds a conversation's route. */
export function spaceOfRoute(groups: SidebarGroup[], route: string): string | undefined {
  return groups.find((group) => group.bots.some((item) => pathOf(item) === route))?.spaceId;
}

/** Whether a space holds an unread conversation; the primary bot is never in `groups`. */
export function spaceHasUnread(groups: SidebarGroup[], spaceId: string): boolean {
  return columnGroups(groups, spaceId).some((group) => group.bots.some(({ chat }) => chat.unread));
}

/**
 * Where a space opens: its last conversation while it still exists there, else its first, else
 * the bare `/app` (an empty space).
 */
export function resolveSpaceRoute(saved: string | null, paths: string[]): string {
  return saved && paths.includes(saved) ? saved : (paths[0] ?? "/app");
}
