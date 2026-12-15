import { QUICK_BAR_PATH } from "./desktop";

export function initialBootstrapTarget(pathname: string, desktop: boolean) {
  // The quick bar reads only its own thread.
  if (pathname === QUICK_BAR_PATH) return null;
  const appRoute = pathname === "/app" || pathname.startsWith("/app/");
  if (!appRoute && !(desktop && pathname === "/")) return null;
  return { botId: appRoute ? botIdFromPath(pathname) : undefined };
}

function botIdFromPath(pathname: string) {
  const segments = pathname.split("/");
  if (segments[2] === "g") return undefined;
  const encoded = segments[2];
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}
