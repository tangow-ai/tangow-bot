import type { Session, WebContents } from "electron";
import { isLoopbackHost } from "./setup-config.js";

type AppPermissionTarget = {
  webContents: WebContents;
  url: string;
};

function httpOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    // LAN HTTP remains a supported server target, but cannot safely receive host permissions.
    return url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname))
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * Install before loading any content, including setup, storage probes and OAuth popups. The app's
 * windows (the main window and the quick bar) each show the connected server's own pages.
 */
export function installSessionPermissions(
  targetSession: Session,
  getApps: () => readonly AppPermissionTarget[],
) {
  function currentApps() {
    return getApps().flatMap((app) => {
      if (app.webContents.isDestroyed() || app.webContents.session !== targetSession) return [];
      const origin = httpOrigin(app.url);
      if (origin === null || httpOrigin(app.webContents.getURL()) !== origin) return [];
      return [{ ...app, origin }];
    });
  }

  function appShowing(contents: WebContents | null) {
    return currentApps().find((app) => app.webContents === contents) ?? null;
  }

  targetSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const app = appShowing(contents);
    if (!app || !details.isMainFrame || httpOrigin(details.requestingUrl) !== app.origin) {
      callback(false);
      return;
    }

    if (permission === "media") {
      // Dictation needs only the microphone. OS consent still applies after this grant.
      callback(
        "securityOrigin" in details &&
          httpOrigin(details.securityOrigin) === app.origin &&
          "mediaTypes" in details &&
          (details.mediaTypes?.length ?? 0) > 0 &&
          details.mediaTypes?.every((type) => type === "audio") === true,
      );
      return;
    }
    callback(permission === "notifications" || permission === "clipboard-sanitized-write");
  });

  targetSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const app = contents === null ? (currentApps()[0] ?? null) : appShowing(contents);
    if (!app || httpOrigin(requestingOrigin) !== app.origin) return false;
    if (
      (details.embeddingOrigin !== undefined &&
        httpOrigin(details.embeddingOrigin) !== app.origin) ||
      (details.securityOrigin !== undefined && httpOrigin(details.securityOrigin) !== app.origin)
    ) {
      return false;
    }

    // Electron can check notifications without a WebContents. Require both origins;
    // never extend this origin-only exception to capture, clipboard or other permissions.
    if (contents === null) {
      return permission === "notifications" && httpOrigin(details.embeddingOrigin) === app.origin;
    }
    if (!details.isMainFrame || httpOrigin(details.requestingUrl) !== app.origin) {
      return false;
    }

    if (permission === "media") return details.mediaType === "audio";
    return permission === "notifications" || permission === "clipboard-sanitized-write";
  });
}
