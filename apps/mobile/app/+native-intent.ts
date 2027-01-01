import { openChat } from "../lib/tab-navigation";

/** Both tangow://thread (Android live status) and tangow:///thread can arrive before the inbox. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  let url: URL;
  try {
    url = new URL(path, "tangow:///");
  } catch {
    return path;
  }
  const pathname = url.pathname || `/${url.hostname}`;
  if (pathname !== "/thread" && pathname !== "/group-thread") return path;
  const params = url.searchParams;
  const key = pathname === "/thread" ? "botId" : "groupId";
  const id = params.get(key);
  if (!id) return path;
  openChat(
    {
      pathname,
      params: {
        [key]: id,
        name: params.get("name") ?? undefined,
        spaceId: params.get("spaceId") ?? undefined,
        messageId: params.get("messageId") ?? undefined,
      },
    },
    "navigate",
  );
  return initial ? "/" : null;
}
