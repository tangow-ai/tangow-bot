import type { NotificationDestination } from "../lib/live-notifications";

let openChat: ((to: NotificationDestination) => void) | undefined;

export function onWidgetTap(open: (to: NotificationDestination) => void) {
  openChat = open;
  return () => {
    openChat = undefined;
  };
}

/** A warm widget link must push over the current draft. Expo can route a cold start normally. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (initial || !openChat) return path;
  try {
    const url = new URL(path);
    if (url.protocol !== "tangow:" || url.pathname) return path;
    const spaceId = url.searchParams.get("spaceId");
    const botId = url.searchParams.get("botId");
    const groupId = url.searchParams.get("groupId");
    // Only the two parameters of a widget tap. Leave named links and message jumps to Expo.
    if (!spaceId || [...url.searchParams].length !== 2) return path;
    if (url.host === "thread" && botId)
      openChat({ pathname: "/thread", params: { botId, spaceId } });
    else if (url.host === "group-thread" && groupId)
      openChat({ pathname: "/group-thread", params: { groupId, spaceId } });
    else return path;
    return null;
  } catch {
    return path;
  }
}
