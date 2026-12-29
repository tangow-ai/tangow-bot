import { QUICK_BAR_PATH } from "./desktop";

export function initialBootstrapTarget(pathname: string, desktop: boolean): ChatTarget | null {
  // The quick bar reads only its own thread.
  if (pathname === QUICK_BAR_PATH) return null;
  const appRoute = pathname === "/app" || pathname.startsWith("/app/");
  if (!appRoute && !(desktop && pathname === "/")) return null;
  return appRoute ? chatTargetOfPath(pathname) : {};
}

export type ChatTarget = { botId?: string; groupId?: string };

/** The conversation an `/app` route opens: `/app/<botId>`, `/app/g/<groupId>`, or none. A query or hash is ignored. */
export function chatTargetOfPath(pathname: string): ChatTarget {
  const segments = (pathname.split(/[?#]/)[0] ?? "").split("/");
  const group = segments[2] === "g";
  const encoded = group ? segments[3] : segments[2];
  if (!encoded) return {};
  try {
    const id = decodeURIComponent(encoded);
    return group ? { groupId: id } : { botId: id };
  } catch {
    return {};
  }
}
