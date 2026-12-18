const STORAGE_PREFIX = "tangow:bots-sidebar-collapsed:";

export function botsSidebarCollapsedStorageKey(userId: string | null | undefined): string | null {
  if (!userId) return null;
  return `${STORAGE_PREFIX}${userId}`;
}

export function readBotsSidebarCollapsed(userId: string | null | undefined): boolean {
  const storageKey = botsSidebarCollapsedStorageKey(userId);
  if (!storageKey) return false;
  try {
    return window.localStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

export function writeBotsSidebarCollapsed(
  userId: string | null | undefined,
  collapsed: boolean,
): void {
  const storageKey = botsSidebarCollapsedStorageKey(userId);
  if (!storageKey) return;
  try {
    if (collapsed) window.localStorage.setItem(storageKey, "1");
    else window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore quota / private-mode failures; in-memory state still applies.
  }
}

const ALL_SPACES_PREFIX = "tangow:all-spaces:";

/** Whether the column lists every space at once, kept per person across reloads. */
export function readAllSpaces(userId: string | null | undefined): boolean {
  if (!userId) return false;
  try {
    return window.localStorage.getItem(`${ALL_SPACES_PREFIX}${userId}`) === "1";
  } catch {
    return false;
  }
}

export function writeAllSpaces(userId: string | null | undefined, all: boolean): void {
  if (!userId) return;
  try {
    if (all) window.localStorage.setItem(`${ALL_SPACES_PREFIX}${userId}`, "1");
    else window.localStorage.removeItem(`${ALL_SPACES_PREFIX}${userId}`);
  } catch {
    // Ignore quota / private-mode failures; in-memory state still applies.
  }
}

const HOME_ROUTE_PREFIX = "tangow:rail-home-route:";

/** The last conversation opened in a space, which Home and the space switcher return to. */
export function readRailHomeRoute(
  userId: string | null | undefined,
  spaceId: string | null | undefined,
): string | null {
  if (!userId || !spaceId) return null;
  try {
    return window.localStorage.getItem(`${HOME_ROUTE_PREFIX}${userId}:${spaceId}`);
  } catch {
    return null;
  }
}

export function writeRailHomeRoute(
  userId: string | null | undefined,
  spaceId: string,
  route: string,
): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(`${HOME_ROUTE_PREFIX}${userId}:${spaceId}`, route);
  } catch {
    // Ignore quota / private-mode failures; the space then opens its first conversation.
  }
}
