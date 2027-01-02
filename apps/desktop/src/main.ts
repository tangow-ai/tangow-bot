import { existsSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  DesktopAccessCredentials,
  DesktopReachability,
  DesktopSetup,
} from "@tangow/contracts";
import type { Session } from "electron";
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  powerMonitor,
  screen,
  session,
  shell,
} from "electron";
import type { StoredAccess } from "./access-store.js";
import { accessStorageAvailable, persistAccess, readAccess } from "./access-store.js";
import type { ElectronAutoUpdater } from "./auto-update.js";
import { DesktopUpdateController, LAUNCH_CHECK_DELAY_MS } from "./auto-update.js";
import { openBrowserAuth } from "./browser-auth.js";
import { microphoneSettingsUrl } from "./microphone-settings.js";
import { oauthCallbackFrom } from "./oauth-callback.js";
import { createPageFetch, createPageHeadReader } from "./page-head.js";
import { QUICK_BAR_WINDOW_OPTIONS, QuickBar } from "./quick-bar.js";
import {
  bundledRendererCandidates,
  contentType,
  forwardedRendererRequestInit,
  immutableRendererAsset,
  isRendererAssetMiss,
} from "./renderer-assets.js";
import { installSessionPermissions } from "./session-permissions.js";
import {
  accessHeaders,
  isRedirectCancelled,
  isTangowHealth,
  normalizeServerUrl,
  parseSetupInput,
  probeFailureMessage,
  readProbeJson,
  resolveAccessInput,
  resolveStartupTarget,
  safeExternalUrl,
  servesBundledRenderer,
  sessionPartitionForServerUrl,
} from "./setup-config.js";
import { clearSetup, readSetup, writeSetup } from "./setup-store.js";
import { DesktopShortcut, isShortcut, readShortcut, writeShortcut } from "./shortcut.js";
import {
  closePillWithPage,
  VoicePill,
  voicePillWindowOptions,
  windowHidden,
} from "./voice-pill.js";
import { WarmWindow } from "./warm-window.js";
import { tellPageWhenMachineLeaves } from "./window-hidden.js";
import { shouldOpenInAppPopup } from "./window-open.js";
import {
  browserWindowOptions,
  developmentIconFile,
  setupWindowOptions,
  WINDOW_BACKGROUND,
  warmWindowTtlMs,
} from "./window-options.js";

const PERFORMANCE_USER_DATA = process.env.TANGOW_PERFORMANCE_USER_DATA;
const PROBE_TIMEOUT_MS = 8_000;
let mainWindow: BrowserWindow | null = null;
const appWindowTargets = new WeakMap<BrowserWindow, string>();
/** The session partition each app window was opened in; null is the default session. */
const appWindowPartitions = new WeakMap<BrowserWindow, string | null>();
/**
 * The server and session of the last app window opened. It outlives that window, which closing
 * destroys after a while, so the quick bar can still open on that session an hour later.
 */
let lastAppSession: { url: string; partition: string | null } | null = null;
let setupWindow: BrowserWindow | null = null;
const bundledRendererInstallations = new Set<string>();
let currentSetup: DesktopSetup | null = null;
/** Cloudflare Access service token for the connected origin, when one is stored. */
let currentAccess: StoredAccess | null = null;
let currentTargetUrl: string | null = null;
let setupError: string | null = null;
let setupSaveInProgress = false;
let openAppPromise: Promise<boolean> | null = null;
/** Prior app window kept until setup is persisted (or the switch is abandoned). */
let pendingPreviousWindow: BrowserWindow | null = null;
let quitting = false;
// Number of short-lived hidden probe windows currently alive. On Windows/Linux,
// destroying the last window fires "window-all-closed" -> app.quit(); a probe
// that runs before the first real window exists must not count as "all closed".
let liveProbeWindows = 0;
const warmWindow = new WarmWindow(
  warmWindowTtlMs(process.env.TANGOW_WARM_WINDOW_TTL_MS),
  () => voicePill.window !== null,
);

const updaterEnvironment = {
  packaged: app.isPackaged,
  version: app.getVersion(),
  disabled: process.env.TANGOW_DISABLE_AUTO_UPDATE === "1",
};
const desktopUpdater = new DesktopUpdateController(
  updaterEnvironment,
  async () => {
    const module = await import("electron-updater");
    return (module.default ?? module).autoUpdater as unknown as ElectronAutoUpdater;
  },
  undefined,
  () => {
    quitting = false;
  },
);
let launchUpdateCheckScheduled = false;

markOnce("rk:main:module-evaluated");
if (PERFORMANCE_USER_DATA) {
  app.setPath("userData", PERFORMANCE_USER_DATA);
  app.setPath("sessionData", path.join(PERFORMANCE_USER_DATA, "session"));
}
app.once("will-finish-launching", () => markOnce("rk:main:will-finish-launching"));
app.once("ready", () => markOnce("rk:main:ready"));
// Includes fresh partitions and popup-created sessions, before they load remote content.
app.on("session-created", (value) => installSessionPermissions(value, permissionTargets));

/** The app window and the quick bar: both load the connected server's own pages. */
function permissionTargets() {
  return [mainWindow, quickBar.window].flatMap((win) => {
    if (win === null || win.isDestroyed()) return [];
    const url = appWindowTargets.get(win);
    return url === undefined ? [] : [{ webContents: win.webContents, url }];
  });
}

function markOnce(name: string) {
  if (performance.getEntriesByName(name).length === 0) performance.mark(name);
}

function windowFrom(event: Electron.IpcMainInvokeEvent) {
  return BrowserWindow.fromWebContents(event.sender);
}

function fromMainWindow(event: Electron.IpcMainInvokeEvent) {
  return mainWindow !== null && windowFrom(event) === mainWindow;
}

/** Dock/taskbar icon for unpackaged launches; packaged builds get theirs from electron-builder. */
function developmentIcon() {
  if (app.isPackaged) return undefined;
  const icon = path.join(app.getAppPath(), "assets", developmentIconFile(process.platform));
  return existsSync(icon) ? icon : undefined;
}

function sessionPartitionKey(targetUrl: string) {
  return sessionPartitionForServerUrl(targetUrl);
}

function legacyDefaultSessionFlag(partition: string) {
  return path.join(
    app.getPath("userData"),
    `legacy-default-${partition.replace(/[^a-zA-Z0-9_-]/g, "_")}.flag`,
  );
}

/**
 * Prefer the default session when that origin already has cookies or site
 * storage there, so upgrades keep localStorage/IndexedDB. Fresh origins get
 * an isolated partition.
 */
async function resolveSessionForTarget(targetUrl: string) {
  const partition = sessionPartitionKey(targetUrl);
  if (partition === null) {
    return { partition: null, value: session.defaultSession };
  }
  if (existsSync(legacyDefaultSessionFlag(partition))) {
    return { partition: null, value: session.defaultSession };
  }
  const origin = safeOrigin(targetUrl);
  if (origin !== null) {
    try {
      const defaultCookies = await session.defaultSession.cookies.get({ url: origin });
      if (defaultCookies.length > 0) {
        await writeFile(legacyDefaultSessionFlag(partition), new Date().toISOString(), "utf8");
        return { partition: null, value: session.defaultSession };
      }
    } catch {
      // Continue with a storage probe when the profile looks pre-partition.
    }
    if (defaultSessionProfileExists() && (await defaultSessionHasOriginData(origin))) {
      try {
        await writeFile(legacyDefaultSessionFlag(partition), new Date().toISOString(), "utf8");
      } catch {
        // Flag is best-effort; still stay on the default session this launch.
      }
      return { partition: null, value: session.defaultSession };
    }
  }
  return { partition, value: session.fromPartition(partition) };
}

function defaultSessionProfileExists() {
  const root = app.getPath("userData");
  return (
    existsSync(path.join(root, "Local Storage")) ||
    existsSync(path.join(root, "IndexedDB")) ||
    existsSync(path.join(root, "Cookies")) ||
    existsSync(path.join(root, "Network", "Cookies")) ||
    existsSync(path.join(root, "Cache Storage"))
  );
}

/** Page storage in the default session means a pre-partition install for this origin. */
async function defaultSessionHasOriginData(origin: string): Promise<boolean> {
  const probe = new BrowserWindow({
    show: false,
    width: 1,
    height: 1,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  // Increment only after construction succeeds so a throw cannot leave the
  // counter stuck > 0 and permanently block quit on Windows/Linux.
  liveProbeWindows++;
  try {
    await probe.loadURL(origin);
    return (await probe.webContents.executeJavaScript(`(async () => {
      if (localStorage.length > 0 || sessionStorage.length > 0) return true;
      if (typeof indexedDB !== "undefined" && indexedDB.databases) {
        try {
          const databases = await indexedDB.databases();
          if (databases.length > 0) return true;
        } catch {}
      }
      if (typeof caches !== "undefined") {
        try {
          const keys = await caches.keys();
          if (keys.length > 0) return true;
        } catch {}
      }
      return false;
    })()`)) as boolean;
  } catch {
    return false;
  } finally {
    if (!probe.isDestroyed()) probe.destroy();
    liveProbeWindows--;
  }
}

/**
 * An app window stays on the connected server. Intentional OAuth flows open the provider's
 * authorize page via a named window; those and same-origin popups get a normal frame. Everything
 * else opens in the system browser, so a connected server cannot navigate the window away.
 */
function guardAppNavigation(win: BrowserWindow, url: string) {
  const appOrigin = safeOrigin(url);
  win.webContents.setWindowOpenHandler(({ url: childUrl, frameName }) => {
    if (voicePill.admits(childUrl, frameName)) {
      return { action: "allow", createWindow: createVoicePillWindow };
    }
    if (shouldOpenInAppPopup(appOrigin, childUrl, frameName)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: oauthPopupWindowOptions(),
      };
    }
    const external = safeExternalUrl(childUrl);
    if (external !== null) void shell.openExternal(external);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, navigationUrl) => {
    if (appOrigin !== null && safeOrigin(navigationUrl) === appOrigin) return;
    event.preventDefault();
    const external = safeExternalUrl(navigationUrl);
    if (external !== null) void shell.openExternal(external);
  });
  // The popup has no address bar, so a loopback redirect would otherwise strand
  // the user on a blank window holding the authorization code in a URL they
  // cannot read. Capture it here and hand it to the app instead. Loopback
  // callbacks to the app's own origin (MCP, in-app localhost) are skipped.
  win.webContents.on("did-create-window", (popup) => {
    const capture = (details: {
      preventDefault: () => void;
      url: string;
      isMainFrame?: boolean;
    }) => {
      // will-redirect can fire for iframes; only the top-level callback counts.
      if (details.isMainFrame === false) return;
      const callback = oauthCallbackFrom(details.url, {
        excludeOrigins: appOrigin !== null ? [appOrigin] : [],
      });
      if (!callback) return;
      details.preventDefault();
      if (!win.isDestroyed()) win.webContents.send("desktop.oauth.callback", callback);
      if (!popup.isDestroyed()) popup.close();
    };
    popup.webContents.on("will-redirect", (details) => capture(details));
    popup.webContents.on("will-navigate", (details) => capture(details));
  });
}

/**
 * The quick bar loads the connected server's `/app/quick` in the app window's session, so its
 * sign-in, bundled renderer and access headers apply. Esc closes it through `desktop.window.close`,
 * which hides it, as does a click anywhere else.
 */
function createQuickBarWindow(url: string, partition: string | null) {
  const win = new BrowserWindow({
    ...QUICK_BAR_WINDOW_OPTIONS,
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      ...(partition === null ? {} : { partition }),
    },
  });
  appWindowTargets.set(win, url);
  guardAppNavigation(win, url);
  floatOverApps(win);
  win.on("blur", () => win.hide());
  win.on("moved", () => quickBar.moved());
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  void win.loadURL(new URL("/app/quick", url).toString()).catch(() => undefined);
  return win;
}

function floatOverApps(win: BrowserWindow) {
  win.setAlwaysOnTop(true, "floating");
  // Over full-screen apps too. A panel is already an accessory window, so the dock icon need not
  // blink while the process type changes.
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
}

function livePage() {
  if (mainWindow === null || mainWindow.isDestroyed()) return null;
  return mainWindow.webContents.isDestroyed() ? null : mainWindow.webContents;
}

const voicePill = new VoicePill<BrowserWindow>({
  behindAnotherApp: () => process.platform === "darwin" && !app.isActive(),
  windowHidden: () => windowHidden(mainWindow),
  displays: () => screen.getAllDisplays(),
  appDisplay: () =>
    mainWindow !== null && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds())
      : screen.getPrimaryDisplay(),
  displayOf: (bounds) => screen.getDisplayMatching(bounds),
  tellPage: (shown) => livePage()?.send("desktop.voicePill.shown", shown),
  voiceOn: (on) => {
    // Chromium slows a hidden page down, and the voice with it. Only then, for the battery.
    livePage()?.setBackgroundThrottling(!on);
    if (!on) warmWindow.released();
  },
  pauseVoice: () => livePage()?.send("desktop.window.hidden"),
});

/** The window the app's page opens for its voice's pill. It stays on the blank page it opens on. */
function createVoicePillWindow(opened: Electron.BrowserWindowConstructorOptions) {
  const win = new BrowserWindow(voicePillWindowOptions(opened));
  const contents = win.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("content-bounds-updated", (event) => event.preventDefault());
  floatOverApps(win);
  win.on("moved", () => voicePill.moved());
  voicePill.adopt(win);
  return contents;
}

/** An app is open on a server, and neither setup nor another opening is under way. */
function appConnected() {
  return (
    currentTargetUrl !== null &&
    openAppPromise === null &&
    (setupWindow === null || setupWindow.isDestroyed())
  );
}

/**
 * The connected server and its session: the live app window's, or the last one's once closing
 * has destroyed it. Null after a server switch that left no window on the connected server.
 */
function quickBarTarget() {
  if (!appConnected() || currentTargetUrl === null) return null;
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    const partition = appWindowPartitions.get(mainWindow);
    if (partition !== undefined) return { url: currentTargetUrl, partition };
  }
  return lastAppSession?.url === currentTargetUrl ? lastAppSession : null;
}

const quickBar = new QuickBar(
  () => {
    const target = quickBarTarget();
    if (target === null) throw new Error("No connected app for the quick bar.");
    return createQuickBarWindow(target.url, target.partition);
  },
  () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
);

function createWindow(url: string, partition: string | null) {
  markOnce("rk:main:window-create-start");
  const icon = developmentIcon();
  const win = new BrowserWindow({
    ...browserWindowOptions(process.platform),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      ...(partition === null ? {} : { partition }),
    },
  });
  mainWindow = win;
  appWindowTargets.set(win, url);
  appWindowPartitions.set(win, partition);
  lastAppSession = { url, partition };
  guardAppNavigation(win, url);
  win.on("close", (event) => {
    if (
      process.platform === "darwin" &&
      !quitting &&
      process.env.TANGOW_DISABLE_WARM_WINDOW !== "1"
    ) {
      event.preventDefault();
      win.hide();
      // macOS emits no `hide` for a window that was not on the screen, as on another Space.
      voicePill.update();
      warmWindow.closed(() => {
        if (mainWindow === win && !win.isDestroyed() && !win.isVisible()) win.destroy();
      });
    }
  });
  win.on("hide", () => voicePill.update());
  win.on("minimize", () => voicePill.update());
  win.on("show", () => voicePill.update());
  win.on("restore", () => voicePill.update());
  closePillWithPage(win, () => voicePill.close());
  win.once("closed", () => {
    warmWindow.reopened();
    if (mainWindow === win) mainWindow = null;
  });
  markOnce("rk:main:window-created");
  if (win.isVisible()) markOnce("rk:main:window-shown");
  win.once("show", () => markOnce("rk:main:window-shown"));
  win.once("ready-to-show", () => markOnce("rk:main:ready-to-show"));
  win.webContents.once("dom-ready", () => markOnce("rk:main:dom-ready"));
  win.webContents.once("did-finish-load", () => markOnce("rk:main:did-finish-load"));
  win.webContents.once("did-stop-loading", () => markOnce("rk:main:did-stop-loading"));
  markOnce("rk:main:load-url-start");
  const loaded = loadAppUrl(win, url).then(
    () => markOnce("rk:main:load-url-resolved"),
    (error: unknown) => {
      markOnce("rk:main:load-url-rejected");
      throw error;
    },
  );
  if (!launchUpdateCheckScheduled) {
    launchUpdateCheckScheduled = true;
    setTimeout(() => void desktopUpdater.check(false), LAUNCH_CHECK_DELAY_MS).unref();
    setInterval(() => void desktopUpdater.check(false), 60 * 60 * 1_000).unref();
  }
  return { loaded, win };
}

/** Access headers for a target, or null when no token was stored for that origin. */
function accessHeadersFor(targetUrl: string): Record<string, string> | null {
  const origin = safeOrigin(targetUrl);
  if (origin === null || currentAccess === null || currentAccess.origin !== origin) return null;
  return accessHeaders(currentAccess);
}

/**
 * One session hook covers every request the app makes to the server: the
 * document, RPC calls, the SSE stream, WebSockets and embedded iframes.
 */
function applyAccessHeaders(targetSession: Session, targetUrl: string) {
  const headers = accessHeadersFor(targetUrl);
  // Only one onBeforeSendHeaders listener may exist per session, and this is
  // the only one Tangow installs, so clearing it here is safe.
  if (headers === null) {
    targetSession.webRequest.onBeforeSendHeaders(null);
    return;
  }
  const origin = new URL(targetUrl).origin;
  targetSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, ...headers } });
  });
}

async function probeDocument(
  url: string,
  access: Record<string, string> | null,
): Promise<string | null> {
  // Test/dev harnesses may load data: or file: documents; only probe real servers.
  if (!url.startsWith("http://") && !url.startsWith("https://")) return null;
  try {
    const response = await net.fetch(url, {
      method: "GET",
      ...(access === null ? {} : { headers: access }),
      redirect: "manual",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    // Allow 3xx (e.g. / → /login); reject hard HTTP errors before opening a window.
    if (response.status >= 400) {
      return `The server answered with HTTP ${response.status}.`;
    }
    return null;
  } catch (error) {
    // A redirect is the allowed case above; manual mode surfaces it as a throw.
    return isRedirectCancelled(error) ? null : probeFailureMessage(error);
  }
}

/**
 * loadURL alone treats many HTTP error documents as success. Reject main-frame
 * failures, renderer crashes during load, HTTP 4xx/5xx main-frame responses, and
 * shells that never mount application content.
 */
function loadAppUrl(win: BrowserWindow, url: string): Promise<void> {
  const contents = win.webContents;
  const targetSession = contents.session;
  let mainStatus: number | undefined;

  targetSession.webRequest.onCompleted({ urls: ["*://*/*"] }, (details) => {
    if (details.webContentsId === contents.id && details.resourceType === "mainFrame") {
      mainStatus = details.statusCode;
    }
  });

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const settle = (error?: Error) => {
      if (settled) return;
      settled = true;
      contents.removeListener("did-fail-load", onFail);
      // Keep render-process-gone until document readiness finishes so a crash
      // during mount still fails the switch.
      targetSession.webRequest.onCompleted(null);
      if (error) {
        contents.removeListener("render-process-gone", onGone);
        reject(error);
        return;
      }
      if (mainStatus !== undefined && mainStatus >= 400) {
        contents.removeListener("render-process-gone", onGone);
        reject(new Error(`The server answered with HTTP ${mainStatus}.`));
        return;
      }
      void waitForMountedAppDocument(contents)
        .then(() => {
          contents.removeListener("render-process-gone", onGone);
          if (contents.isCrashed()) {
            reject(new Error("Renderer stopped after load."));
            return;
          }
          resolve();
        })
        .catch((inspectError: unknown) => {
          contents.removeListener("render-process-gone", onGone);
          reject(inspectError instanceof Error ? inspectError : new Error(String(inspectError)));
        });
    };

    const onFail = (
      _event: Electron.Event,
      _errorCode: number,
      errorDescription: string,
      _validatedURL: string,
      isMainFrame: boolean,
    ) => {
      if (isMainFrame) settle(new Error(errorDescription || "Page failed to load."));
    };
    const onGone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
      settle(new Error(`Renderer stopped (${details.reason}).`));
    };

    contents.on("did-fail-load", onFail);
    contents.on("render-process-gone", onGone);
    void contents.loadURL(url).then(
      async () => {
        // onCompleted can lag loadURL; wait briefly for the main-frame status.
        const deadline = Date.now() + 500;
        while (mainStatus === undefined && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 10));
        }
        settle();
      },
      (error: unknown) => {
        settle(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Empty `#root` shells and session-pending skeletons count as loaded HTML but are
 * not a usable app. After session resolves, wait for a bootstrapped shell
 * (`data-ready` / shell-ready mark) or an auth/welcome/onboarding surface so a
 * bare Suspense fallback or pre-bootstrap ShellPage cannot pass. Plain e2e
 * fixtures omit the Tangow app-state marker.
 */
async function waitForMountedAppDocument(contents: Electron.WebContents) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (contents.isCrashed()) throw new Error("Renderer stopped after load.");
    const ready = (await contents.executeJavaScript(`(() => {
      const appState =
        document.querySelector("[data-tangow-app-state]")?.getAttribute("data-tangow-app-state") ??
        null;
      if (appState === "session-pending") return false;

      const shell = document.querySelector('[data-testid="shell-root"]');
      const shellBootstrapped = Boolean(
        (shell && shell.getAttribute("data-ready") === "true") ||
          performance.getEntriesByName("rk:renderer:shell-ready").length > 0,
      );
      const authOrWelcomeSurface = Boolean(
        document.querySelector('[data-tangow-surface="welcome"]') ||
          document.querySelector(
            'form input[type="email"], form input[name="email"], form input#email',
          ) ||
          Array.from(document.querySelectorAll("button")).some((button) =>
            /sign\\s*in/i.test((button.textContent || "").trim()),
          ) ||
          document.querySelector(
            '[aria-label="Model"], [aria-label="Model id"], [aria-label="Models from server"]',
          ),
      );
      const surfaceReady = shellBootstrapped || authOrWelcomeSurface;
      const sessionReady =
        appState === "ready" ||
        performance.getEntriesByName("rk:renderer:session-committed").length > 0;
      if (sessionReady && surfaceReady) return true;

      // Desktop e2e fixtures mount a plain page without Tangow app-state markers.
      if (appState === null) {
        const bodyText = (document.body?.innerText || "").trim();
        if (bodyText.includes("Opening your Space")) return false;
        if (bodyText === "Loading…" || bodyText === "Loading...") return false;
        const mainText = (document.querySelector("main")?.textContent || "").trim();
        const rootChildren = document.getElementById("root")?.childElementCount ?? 0;
        return mainText.length > 0 || rootChildren > 0;
      }
      return false;
    })()`)) as boolean;
    if (ready) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("The server page did not become ready.");
}

async function installBundledRenderer(
  targetUrl: string,
  targetSession: Session,
  partition: string | null,
) {
  if (!app.isPackaged || process.env.TANGOW_DISABLE_BUNDLED_RENDERER === "1") return;
  if (!servesBundledRenderer(targetUrl)) return;
  const webUrl = new URL(targetUrl);
  const installationKey = `${partition ?? "default"}:${webUrl.protocol}`;
  if (bundledRendererInstallations.has(installationKey)) return;
  const root = path.join(process.resourcesPath, "web");

  await targetSession.protocol.handle(webUrl.protocol.slice(0, -1), async (request) => {
    const forward = () => {
      return targetSession.fetch(
        request,
        forwardedRendererRequestInit(request, webUrl.origin, accessHeadersFor(targetUrl)),
      );
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      return forward();
    }
    const acceptsHtml = request.headers.get("accept")?.includes("text/html") ?? false;
    const candidates = bundledRendererCandidates(root, request.url, webUrl.origin, acceptsHtml);
    if (!candidates) return forward();
    for (const file of candidates) {
      let body: Buffer | null = null;
      try {
        if (request.method === "HEAD") {
          if (!(await stat(file)).isFile()) continue;
        } else {
          body = await readFile(file);
        }
      } catch (error) {
        if (isRendererAssetMiss(error)) continue;
        throw error;
      }
      const headers = new Headers({
        "cache-control": immutableRendererAsset(file)
          ? "public, max-age=31536000, immutable"
          : "no-cache",
        "content-type": contentType(file),
        "x-content-type-options": "nosniff",
      });
      return new Response(body, { headers });
    }
    return forward();
  });
  bundledRendererInstallations.add(installationKey);
  markOnce("rk:main:bundled-renderer-ready");
}

function oauthPopupWindowOptions() {
  return {
    width: 560,
    height: 720,
    frame: true,
    titleBarStyle: "default" as const,
    autoHideMenuBar: true,
    backgroundColor: WINDOW_BACKGROUND,
    webPreferences: {
      preload: "",
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  };
}

function createSetupWindow() {
  const icon = developmentIcon();
  const win = new BrowserWindow({
    ...setupWindowOptions(process.platform),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "setup-preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // A long pull runs while this window sits behind others; throttled timers would freeze it.
      backgroundThrottling: false,
    },
  });
  setupWindow = win;
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("closed", () => {
    if (setupWindow === win) setupWindow = null;
    // Closing setup without saving restores a connected session (Change Server cancel).
    restoreAppWindowAfterSetup();
  });
  void win.loadFile(path.join(import.meta.dirname, "setup.html"));
  markOnce("rk:main:setup-window-created");
  return win;
}

/** Hide the app while setup is open; do not clear the saved target until a new one opens. */
function showSetupWindow(error: string | null = null) {
  setupError = error;

  let win: BrowserWindow;
  if (setupWindow !== null && !setupWindow.isDestroyed()) {
    if (error !== null) setupWindow.reload();
    win = setupWindow;
  } else {
    win = createSetupWindow();
  }
  // The pill would otherwise float in the place of the hidden app, and its voice go on.
  voicePill.close();
  if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.hide();
  // Pauses the voice even when macOS emits no `hide`: the window may not have been on the screen.
  voicePill.update();
  win.show();
  win.focus();
  return win;
}

function restoreAppWindowAfterSetup() {
  if (quitting) return;
  if (setupWindow !== null && !setupWindow.isDestroyed()) return;
  if (mainWindow === null || mainWindow.isDestroyed() || currentTargetUrl === null) return;
  warmWindow.reopened();
  mainWindow.show();
  mainWindow.focus();
}

function installApplicationMenu() {
  const changeServer: Electron.MenuItemConstructorOptions = {
    id: "change-server",
    label: "Change Tangow Server…",
    accelerator: "CmdOrCtrl+Shift+K",
    click: () => showSetupWindow(),
  };
  const template: Electron.MenuItemConstructorOptions[] =
    process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              changeServer,
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
          { role: "editMenu" },
          { role: "windowMenu" },
        ]
      : [
          {
            label: "File",
            submenu: [changeServer, { type: "separator" }, { role: "quit" }],
          },
          { role: "editMenu" },
          { role: "windowMenu" },
        ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Setup IPC must only answer the setup window, never a connected Tangow server. */
function fromSetupWindow(event: Electron.IpcMainInvokeEvent) {
  return (
    setupWindow !== null && !setupWindow.isDestroyed() && event.sender === setupWindow.webContents
  );
}

async function probeServer(
  rawUrl: string,
  access: Record<string, string> | null = null,
  signal?: AbortSignal,
): Promise<DesktopReachability> {
  const url = normalizeServerUrl(rawUrl);
  if (url === null) return { ok: false, error: "Enter a valid http:// or https:// address." };
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);

  try {
    const response = await net.fetch(`${url}/rpc/health`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(access ?? {}) },
      body: JSON.stringify({ json: {} }),
      cache: "no-store",
      credentials: "omit",
      redirect: "manual",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        url,
        error: `The server answered with HTTP ${response.status}.`,
      };
    }
    const health = await readProbeJson(response);
    if (!isTangowHealth(health)) {
      return {
        ok: false,
        status: response.status,
        url,
        error: "That address did not respond like a Tangow server.",
      };
    }
    return {
      ok: true,
      status: response.status,
      url,
    };
  } catch (error) {
    return { ok: false, url, error: probeFailureMessage(error) };
  }
}

function openApp(targetUrl: string) {
  if (openAppPromise !== null) return openAppPromise;
  openAppPromise = openAppOnce(targetUrl).finally(() => {
    openAppPromise = null;
  });
  return openAppPromise;
}

function openFailureDetail(error: unknown): string {
  if (error instanceof Error) {
    const { message } = error;
    if (
      message.startsWith("The server answered with HTTP") ||
      message.startsWith("The server page loaded empty") ||
      message.startsWith("The server page did not become ready") ||
      message.startsWith("Renderer stopped") ||
      message.startsWith("Page failed to load")
    ) {
      return message;
    }
  }
  return probeFailureMessage(error);
}

async function openAppOnce(targetUrl: string) {
  const target = await resolveSessionForTarget(targetUrl);
  const previous = mainWindow;
  let win: BrowserWindow | null = null;
  try {
    applyAccessHeaders(target.value, targetUrl);
    const documentError = await probeDocument(targetUrl, accessHeadersFor(targetUrl));
    if (documentError !== null) {
      throw new Error(documentError);
    }
    await installBundledRenderer(targetUrl, target.value, target.partition);
    const created = createWindow(targetUrl, target.partition);
    win = created.win;
    await created.loaded;
    currentTargetUrl = targetUrl;
    setupError = null;
    // Keep the previous window until the caller commits (after setup.json is written).
    pendingPreviousWindow =
      previous !== null && !previous.isDestroyed() && previous !== win ? previous : null;
    if (pendingPreviousWindow !== null) pendingPreviousWindow.hide();
    return true;
  } catch (error) {
    pendingPreviousWindow = null;
    // Keep the previous app window so Cancel / close can restore it.
    if (previous !== null && !previous.isDestroyed()) mainWindow = previous;
    // Show the setup window BEFORE destroying the failed one: on Windows/Linux,
    // destroying the last window fires "window-all-closed" -> app.quit() before
    // showSetupWindow() runs, so the app silently exits instead of showing this error.
    showSetupWindow(`Could not open that server. ${openFailureDetail(error)}`);
    if (win !== null && !win.isDestroyed()) win.destroy();
    return false;
  }
}

/** Drop the previous app window after the new server is opened and persisted. */
function commitPendingAppSwitch() {
  const bar = quickBar.window;
  if (bar !== null && appWindowTargets.get(bar) !== currentTargetUrl) quickBar.destroy();
  const previous = pendingPreviousWindow;
  pendingPreviousWindow = null;
  if (previous !== null && !previous.isDestroyed() && previous !== mainWindow) previous.destroy();
}

/**
 * Undo an open that could not be persisted. When a prior session exists, restore
 * it. On first run keep the connected window so the user can retry save.
 */
function abandonPendingAppSwitch(
  previousSetup: DesktopSetup | null,
  previousUrl: string | null,
  previousAccess: StoredAccess | null,
): "restored" | "kept" {
  quickBar.destroy();
  const previous = pendingPreviousWindow;
  pendingPreviousWindow = null;
  if (previous !== null && !previous.isDestroyed()) {
    const failed = mainWindow;
    if (failed !== null && !failed.isDestroyed() && failed !== previous) failed.destroy();
    mainWindow = previous;
    currentSetup = previousSetup;
    currentAccess = previousAccess;
    currentTargetUrl = previousUrl;
    // If setup was already closed (e.g. during a slow write), make the restored
    // session visible — otherwise macOS can be left with no shown window.
    if (setupWindow === null || setupWindow.isDestroyed()) {
      warmWindow.reopened();
      previous.show();
      previous.focus();
    }
    return "restored";
  }
  return "kept";
}

/** Watch for a renderer crash until setup is persisted (or the switch is abandoned). */
function watchRendererUntilCommitted(win: BrowserWindow) {
  let crashed = false;
  const onGone = () => {
    crashed = true;
  };
  win.webContents.once("render-process-gone", onGone);
  return {
    crashed: () => crashed || (!win.isDestroyed() && win.webContents.isCrashed()),
    dispose: () => {
      if (!win.isDestroyed()) win.webContents.removeListener("render-process-gone", onGone);
    },
  };
}

function destroySetupWindow() {
  const setup = setupWindow;
  setupWindow = null;
  if (setup !== null && !setup.isDestroyed()) setup.destroy();
}

/** Best-effort restore of setup.json after a failed save that already wrote disk. */
async function rollbackSetupFile(
  userDataDir: string,
  previousSetup: DesktopSetup | null,
  previousAccess: StoredAccess | null,
) {
  try {
    if (previousSetup !== null) await writeSetup(userDataDir, previousSetup);
    else await clearSetup(userDataDir);
    await persistAccess(userDataDir, previousAccess);
  } catch {
    // Disk rollback is best-effort; callers already restored in-memory state when possible.
  }
}

/**
 * After a renderer crash around save: restore prior setup when possible, otherwise
 * drop the crashed first-run window so setup remains the only recovery surface.
 */
async function recoverFromCrashedSave(
  userDataDir: string,
  previousSetup: DesktopSetup | null,
  previousUrl: string | null,
  previousAccess: StoredAccess | null,
): Promise<string> {
  const outcome = abandonPendingAppSwitch(previousSetup, previousUrl, previousAccess);
  await rollbackSetupFile(userDataDir, previousSetup, previousAccess);
  if (outcome === "kept") {
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.destroy();
    mainWindow = null;
    currentSetup = previousSetup;
    currentAccess = previousAccess;
    currentTargetUrl = previousUrl;
  }
  const message =
    previousSetup !== null
      ? "Could not open that server. Renderer stopped. The previous instance was restored for the next launch."
      : "Could not open that server. Renderer stopped.";
  showSetupWindow(message);
  return message;
}

function safeOrigin(targetUrl: string) {
  try {
    return new URL(targetUrl).origin;
  } catch {
    return null;
  }
}

/**
 * Shows the window the person left, or opens the app again. True when the app window is up,
 * so it can be told what to show.
 */
function bringToFront(): boolean {
  if (setupWindow !== null && !setupWindow.isDestroyed()) {
    setupWindow.show();
    setupWindow.focus();
    return false;
  }
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    warmWindow.reopened();
    mainWindow.show();
    mainWindow.focus();
    return true;
  }
  if (openAppPromise !== null) return false;
  if (currentTargetUrl === null) showSetupWindow(setupError);
  else
    void openApp(currentTargetUrl).then((opened) => {
      if (opened) commitPendingAppSwitch();
    });
  return false;
}

/** A press that had to open the app again, kept until its page listens. */
let openPrimaryPending = false;

/** Tangow comes forward on the primary bot's conversation. */
function openPrimaryFromShortcut() {
  // A shortcut pressed in another app must take the focus from it, unlike a dock click.
  app.focus({ steal: true });
  if (bringToFront()) mainWindow?.webContents.send("desktop.shortcut.openPrimary");
  // Not for setup: a press there must not jump to the primary bot once setup is done.
  else if (setupWindow === null || setupWindow.isDestroyed()) openPrimaryPending = true;
}

/**
 * The global shortcut toggles the quick bar over whatever app is in front. Until an app is
 * connected, and while setup is open, it brings Tangow forward instead.
 */
function onShortcutPress() {
  // The bar never needs the main window alive: closing destroys that window after a while, and
  // the bar's main use is being called from another app long after.
  if (quickBar.window !== null ? appConnected() : quickBarTarget() !== null) quickBar.toggle();
  else openPrimaryFromShortcut();
}

app.whenReady().then(async () => {
  installSessionPermissions(session.defaultSession, permissionTargets);
  const userDataDir = app.getPath("userData");
  currentSetup = await readSetup(userDataDir);
  currentAccess = await readAccess(userDataDir);
  const savedShortcut = await readShortcut(userDataDir);
  const target = resolveStartupTarget({
    envUrl: process.env.TANGOW_WEB_URL,
    saved: currentSetup,
    forceSetup: process.env.TANGOW_FORCE_SETUP === "1",
  });
  if (process.env.TANGOW_PERFORMANCE_CLEAR_CACHE === "1") {
    const cacheSessions = new Set<Session>([session.defaultSession]);
    if (target.kind === "app") {
      cacheSessions.add((await resolveSessionForTarget(target.url)).value);
    }
    await Promise.all(
      [...cacheSessions].flatMap((value) => [value.clearCache(), value.clearCodeCaches({})]),
    );
    markOnce("rk:main:caches-cleared");
  }

  const icon = developmentIcon();
  if (process.platform === "darwin" && icon) app.dock?.setIcon(icon);
  installApplicationMenu();
  tellPageWhenMachineLeaves(powerMonitor, () =>
    mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : null,
  );
  const browserAuthAttempts = new Map<string, AbortController>();
  const cancelBrowserAuth = () => {
    for (const attempt of browserAuthAttempts.values()) attempt.abort();
    browserAuthAttempts.clear();
  };
  app.on("before-quit", cancelBrowserAuth);
  ipcMain.handle("desktop.oauth.open", async (event, url: unknown) => {
    if (
      !fromMainWindow(event) ||
      event.senderFrame !== event.sender.mainFrame ||
      typeof url !== "string" ||
      url.length > 16_384
    )
      throw new Error("Invalid sign-in request.");
    if (browserAuthAttempts.has(url) || browserAuthAttempts.size >= 8) {
      throw new Error("A sign-in attempt is already active. Cancel it and retry.");
    }
    const controller = new AbortController();
    browserAuthAttempts.set(url, controller);
    const stop = () => controller.abort();
    const expiry = setTimeout(stop, 10 * 60_000);
    expiry.unref();
    event.sender.once("destroyed", stop);
    event.sender.once("did-navigate", stop);
    controller.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(expiry);
        event.sender.removeListener("destroyed", stop);
        event.sender.removeListener("did-navigate", stop);
        if (browserAuthAttempts.get(url) === controller) browserAuthAttempts.delete(url);
      },
      { once: true },
    );
    try {
      await openBrowserAuth(url, {
        signal: controller.signal,
        onClose: stop,
        openExternal: (target) => shell.openExternal(target),
        onCallback: (callback) => {
          if (!event.sender.isDestroyed()) event.sender.send("desktop.oauth.callback", callback);
        },
      });
    } catch {
      controller.abort();
      throw new Error("Could not open browser sign-in. Close other sign-in attempts and retry.");
    }
  });
  ipcMain.handle("desktop.oauth.cancel", (event, url: unknown) => {
    if (
      !fromMainWindow(event) ||
      event.senderFrame !== event.sender.mainFrame ||
      typeof url !== "string"
    )
      return;
    browserAuthAttempts.get(url)?.abort();
  });
  // Link previews for sites that refuse the server: this computer reads the start of the page,
  // in a partition of its own (in memory, no cookies in or out), and the renderer sends it on.
  const pageHeadSession = session.fromPartition("tangow-link-preview");
  const pageHead = createPageHeadReader(
    createPageFetch(
      (url) =>
        net.request({
          url,
          session: pageHeadSession,
          method: "GET",
          credentials: "omit",
          redirect: "manual",
          useSessionCookies: false,
        }),
      async (hostname) =>
        (await pageHeadSession.resolveHost(hostname)).endpoints.map((endpoint) => endpoint.address),
    ),
  );
  ipcMain.handle("desktop.pageHead.read", (event, url: unknown, id: unknown) => {
    if (!fromMainWindow(event) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("Invalid page request.");
    }
    return pageHead.read(url, id);
  });
  ipcMain.handle("desktop.pageHead.cancel", (event, id: unknown) => {
    if (!fromMainWindow(event) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("Invalid page request.");
    }
    pageHead.cancel(id);
  });
  // macOS only: elsewhere a global ⌥Space would take a key combination people type with.
  const shortcut =
    process.platform === "darwin"
      ? new DesktopShortcut(globalShortcut, onShortcutPress, (accelerator) =>
          writeShortcut(userDataDir, accelerator),
        )
      : null;
  if (shortcut) {
    shortcut.start(savedShortcut);
    app.on("will-quit", () => shortcut.stop());
  }
  const shortcutFor = (event: Electron.IpcMainInvokeEvent) => {
    if (!shortcut || !fromMainWindow(event) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("Invalid shortcut request.");
    }
    return shortcut;
  };
  ipcMain.handle("desktop.shortcut.state", (event) => shortcutFor(event).state());
  ipcMain.handle("desktop.shortcut.takePending", (event) => {
    shortcutFor(event);
    const pending = openPrimaryPending;
    openPrimaryPending = false;
    return pending;
  });
  ipcMain.handle("desktop.shortcut.set", (event, accelerator: unknown) => {
    const shortcut = shortcutFor(event);
    if (accelerator !== null && !isShortcut(accelerator)) throw new Error("Invalid shortcut.");
    return shortcut.set(accelerator);
  });
  const fromQuickBar = (event: Electron.IpcMainInvokeEvent) => {
    const win = quickBar.window;
    if (win === null || event.sender !== win.webContents) return false;
    return event.senderFrame === event.sender.mainFrame;
  };
  ipcMain.handle("desktop.quickBar.openInApp", (event) => {
    if (!fromQuickBar(event)) throw new Error("Invalid quick bar request.");
    quickBar.hide();
    openPrimaryFromShortcut();
  });
  ipcMain.handle("desktop.quickBar.resize", (event, height: unknown) => {
    if (!fromQuickBar(event) || typeof height !== "number") {
      throw new Error("Invalid quick bar request.");
    }
    quickBar.resize(height);
  });
  ipcMain.handle("desktop.microphoneSettings.open", async (event) => {
    await shell.openExternal(microphoneSettingsUrl(event, mainWindow?.webContents ?? null));
  });
  // macOS only: elsewhere no page is given the name that opens the pill's window.
  if (process.platform === "darwin") {
    app.on("did-resign-active", () => voicePill.update());
    app.on("did-become-active", () => voicePill.update());
    const refusePill = () => {
      throw new Error("Invalid voice pill request.");
    };
    const fromApp = (event: Electron.IpcMainInvokeEvent) =>
      fromMainWindow(event) && event.senderFrame === event.sender.mainFrame;
    ipcMain.handle("desktop.voicePill.name", (event) =>
      fromApp(event) ? voicePill.nextName() : refusePill(),
    );
    ipcMain.handle("desktop.voicePill.resize", (event, width: unknown, height: unknown) => {
      if (!fromApp(event) || typeof width !== "number" || typeof height !== "number")
        return refusePill();
      if (!voicePill.resize(width, height)) refusePill();
    });
    ipcMain.handle("desktop.voicePill.openApp", (event) => {
      if (!fromApp(event) || !voicePill.window?.isVisible()) refusePill();
      app.focus({ steal: true });
      bringToFront();
    });
  }
  ipcMain.handle("desktop.platform", () => process.platform);
  ipcMain.handle("desktop.window.close", (event) => {
    windowFrom(event)?.close();
  });
  ipcMain.handle("desktop.window.minimize", (event) => {
    windowFrom(event)?.minimize();
  });
  ipcMain.handle("desktop.window.toggleMaximize", (event) => {
    const win = windowFrom(event);
    if (!win) return;
    if (win.isMaximized() || win.isFullScreen()) {
      win.setFullScreen(false);
      if (win.isMaximized()) win.unmaximize();
    } else {
      win.maximize();
    }
  });
  ipcMain.handle("desktop.window.state", (event) => {
    const win = windowFrom(event);
    return {
      minimized: win?.isMinimized() ?? false,
      maximized: win?.isMaximized() ?? false,
      fullScreen: win?.isFullScreen() ?? false,
    };
  });
  ipcMain.handle("desktop.update.state", () => desktopUpdater.state());
  ipcMain.handle("desktop.update.check", (event) =>
    fromMainWindow(event) ? desktopUpdater.check(true) : desktopUpdater.state(),
  );
  ipcMain.handle("desktop.update.download", (event) =>
    fromMainWindow(event) ? desktopUpdater.download() : desktopUpdater.state(),
  );
  ipcMain.handle("desktop.update.install", async (event) => {
    if (!fromMainWindow(event) || desktopUpdater.state().phase !== "ready") {
      return desktopUpdater.state();
    }
    quitting = true;
    const state = await desktopUpdater.install();
    // A failed install stays ready for retry but reports a message. Restore normal
    // window behavior while the user keeps working after that failure.
    if (state.phase !== "ready" || state.message !== null) quitting = false;
    return state;
  });
  ipcMain.handle("desktop.setup.state", (event) => {
    if (!fromSetupWindow(event)) return null;
    return {
      saved: currentSetup,
      // The client ID shows a token is configured; the secret never leaves main.
      savedAccessClientId: currentAccess?.clientId ?? null,
      error: setupError ?? undefined,
    };
  });

  ipcMain.handle("desktop.setup.test", async (event, url: unknown, access: unknown) => {
    if (!fromSetupWindow(event)) return { ok: false, error: "Setup is not active." };
    if (typeof url !== "string") return { ok: false, error: "Enter a server address." };
    // normalizeServerUrl returns the canonical origin the token would be sent to.
    const origin = normalizeServerUrl(url);
    const credentials = origin === null ? null : resolveAccessInput(access, currentAccess, origin);
    return probeServer(url, accessHeaders(credentials));
  });

  ipcMain.handle("desktop.setup.save", async (event, payload: unknown, access: unknown) => {
    if (!fromSetupWindow(event)) return { ok: false, error: "Setup is not active." };
    if (setupSaveInProgress)
      return { ok: false, error: "A connection attempt is already running." };
    setupSaveInProgress = true;
    const previousSetup = currentSetup;
    const previousAccess = currentAccess;
    const previousUrl = currentTargetUrl;
    try {
      const setup = parseSetupInput(payload);
      if (setup === null) {
        return {
          ok: false,
          error: "Enter a valid server address. Public servers require HTTPS.",
        };
      }

      const origin = new URL(setup.serverUrl).origin;
      const credentials: DesktopAccessCredentials | null = resolveAccessInput(
        access,
        currentAccess,
        origin,
      );
      if (credentials !== null && !accessStorageAvailable()) {
        return {
          ok: false,
          error:
            "This system has no secure credential storage, so the Cloudflare Access token cannot be saved.",
        };
      }

      const nextAccess: StoredAccess | null =
        credentials === null ? null : { ...credentials, origin };
      const reachability = await probeServer(setup.serverUrl, accessHeaders(credentials));
      if (!reachability.ok) return { ok: false, error: reachability.error };

      // Open before persisting so a failed renderer load keeps the last working setup.
      currentSetup = setup;
      currentAccess = nextAccess;
      const opened = await openApp(setup.serverUrl);
      if (!opened) {
        currentSetup = previousSetup;
        currentAccess = previousAccess;
        return {
          ok: false,
          error: "Could not open that server. The previous instance was left unchanged.",
        };
      }

      const appWindow = mainWindow;
      const rendererWatch =
        appWindow !== null && !appWindow.isDestroyed()
          ? watchRendererUntilCommitted(appWindow)
          : null;
      try {
        // Token first: a failed setup write rolls both back together.
        await persistAccess(userDataDir, nextAccess);
        await writeSetup(userDataDir, setup);
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(
            userDataDir,
            previousSetup,
            previousUrl,
            previousAccess,
          );
          return { ok: false, error: message };
        }
        // Commit while the crash listener is still armed.
        commitPendingAppSwitch();
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(
            userDataDir,
            previousSetup,
            previousUrl,
            previousAccess,
          );
          return { ok: false, error: message };
        }
        destroySetupWindow();
        // Final check after setup closes — a crash in this gap still rolls back.
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(
            userDataDir,
            previousSetup,
            previousUrl,
            previousAccess,
          );
          return { ok: false, error: message };
        }
        return { ok: true };
      } catch {
        // setup.json is written atomically, so only the token can be left ahead of it.
        await persistAccess(userDataDir, previousAccess).catch(() => undefined);
        const outcome = abandonPendingAppSwitch(previousSetup, previousUrl, previousAccess);
        return {
          ok: false,
          error:
            outcome === "restored"
              ? "Could not save setup. The previous instance was restored."
              : "Connected, but could not save setup for the next launch. Try Continue again.",
        };
      } finally {
        rendererWatch?.dispose();
      }
    } finally {
      setupSaveInProgress = false;
    }
  });

  ipcMain.handle("desktop.setup.quit", (event) => {
    if (fromSetupWindow(event)) app.quit();
  });
  // Register before startup awaits so macOS dock clicks during probe/open are handled.
  app.on("activate", () => {
    bringToFront();
  });

  if (target.kind === "setup") {
    showSetupWindow();
  } else if (target.source === "saved") {
    const reachability = await probeServer(target.url);
    if (reachability.ok) {
      if (await openApp(target.url)) {
        commitPendingAppSwitch();
        destroySetupWindow();
      }
    } else {
      showSetupWindow(`Could not reconnect to the saved server. ${reachability.error}`);
    }
  } else {
    if (await openApp(target.url)) {
      commitPendingAppSwitch();
      destroySetupWindow();
    }
  }
});

app.on("window-all-closed", () => {
  // A hidden session probe (defaultSessionHasOriginData) can be the only window
  // during startup; its teardown must not quit the app.
  if (liveProbeWindows > 0) return;
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  quitting = true;
  voicePill.close();
  warmWindow.reopened();
});
