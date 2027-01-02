/**
 * `unsupported` covers an unpackaged build and a repository with no published releases, which is
 * the normal state for a fork. It is not an error the user needs to act on. Automatic checks stay
 * frozen after an empty feed; a manual check may retry when the install itself supports updates.
 */
export type DesktopUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "unsupported"
  | "error";

export interface DesktopUpdateState {
  phase: DesktopUpdatePhase;
  /** The installed desktop release, which can drift from the server this app points at. */
  currentVersion: string;
  availableVersion: string | null;
  /** Download progress 0-100, only while `downloading`. */
  percent: number | null;
  message: string | null;
  checkedAt: string | null;
}

export interface TangowDesktopUpdate {
  state: () => Promise<DesktopUpdateState>;
  check: () => Promise<DesktopUpdateState>;
  download: () => Promise<DesktopUpdateState>;
  /** Quits and relaunches into the downloaded release; only useful once `phase` is `ready`. */
  install: () => Promise<DesktopUpdateState>;
}

export interface TangowDesktopOAuthCallback {
  code: string;
  state?: string;
}

export interface DesktopShortcutState {
  /** An Electron accelerator such as `Alt+Space`, or null when the shortcut is off. */
  accelerator: string | null;
  /** False when another app held the combination at launch. */
  active: boolean;
}

export interface TangowDesktop {
  platform: string;
  /** The global shortcut that toggles the quick bar. Only the macOS app has it. */
  shortcut?: {
    state: () => Promise<DesktopShortcutState>;
    /** When another app holds `accelerator`, nothing changes and `taken` is true. */
    set: (accelerator: string | null) => Promise<DesktopShortcutState & { taken?: boolean }>;
    /** Returns an unsubscribe function. */
    onOpenPrimary: (listener: () => void) => () => void;
  };
  /**
   * The macOS quick bar's floating window, which the global shortcut toggles over any app. Only
   * that window's page may call it.
   */
  quickBar?: {
    /** Hides the bar and brings the app forward on the primary bot's conversation. */
    openInApp: () => Promise<void>;
    /** The page's height in CSS px; the window keeps its top and stays on its display. */
    resize: (height: number) => Promise<void>;
  };
  /** Opens the microphone page of macOS System Settings. Only the macOS app has it. */
  openMicrophoneSettings?: () => Promise<void>;
  /**
   * The voice's pill over the other apps (macOS). The app's page opens its window and draws in it;
   * the desktop shows it while another app is in front. Only the app's own window may call it.
   */
  voicePill?: {
    /** The name to open `about:blank` under, good for one window. */
    name: () => Promise<string>;
    /** The window's size in CSS px, within the desktop's own limits. */
    resize: (width: number, height: number) => Promise<void>;
    /** Brings Tangow to the front. Refused unless the pill shows. */
    openApp: () => Promise<void>;
    /** Whether the window shows, on each change; hidden until told. Returns an unsubscribe function. */
    onShown: (listener: (shown: boolean) => void) => () => void;
  };
  window: {
    close: () => Promise<void>;
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    state: () => Promise<{ minimized: boolean; maximized: boolean; fullScreen: boolean }>;
    /**
     * The window is hidden or minimized without the voice's pill on the screen, or the computer
     * was locked or put to sleep; there is no event for the return. Returns an unsubscribe function. Optional for older desktops.
     */
    onHidden?: (listener: () => void) => () => void;
  };
  update: TangowDesktopUpdate;
  /**
   * Link previews for sites that refuse the server: this computer reads the start of the page
   * (no cookies, public http(s) hosts only, 512 KiB at most) and the composer sends it to the
   * server. Null when the page cannot be read. Optional for older desktops.
   */
  pageHead?: {
    /** `id` names the read so `cancel` can stop it and free its slot. */
    read: (url: string, id: string) => Promise<{ head: string; contentType: string } | null>;
    /** Optional for desktops that predate it. */
    cancel?: (id: string) => Promise<void>;
  };
  oauth: {
    /**
     * Open system-browser auth. A redirect_uri must be HTTP loopback with state;
     * URLs without a redirect use backend polling. Optional for older desktops.
     */
    open?: (authorizationUrl: string) => Promise<void>;
    cancel?: (authorizationUrl: string) => Promise<void>;
    /**
     * Authorization codes captured from the system browser or a legacy popup.
     * Returns an unsubscribe function.
     */
    onCallback: (listener: (callback: TangowDesktopOAuthCallback) => void) => () => void;
  };
}

/** The Tangow server the desktop app was pointed at during first-run setup. */
export interface DesktopSetup {
  serverUrl: string;
}

/**
 * Cloudflare Access service token used to reach a server that sits behind Access.
 * Never part of `DesktopSetup`: the secret is stored encrypted, apart from setup.json.
 */
export interface DesktopAccessCredentials {
  clientId: string;
  clientSecret: string;
}

export interface DesktopSetupState {
  saved: DesktopSetup | null;
  /** Client ID of the stored Access token, so setup can show one is configured. */
  savedAccessClientId: string | null;
  /** Present when a saved or newly selected server could not be reopened. */
  error?: string;
}

export interface DesktopReachability {
  ok: boolean;
  /** HTTP status when the server answered, absent when it could not be reached. */
  status?: number;
  /** Normalized URL that was probed, absent when the input was not a usable URL. */
  url?: string;
  error?: string;
}

/**
 * Bridge exposed only to the first-run setup window. The app window keeps the
 * narrower `tangowDesktop` bridge so a connected server can never re-point the app.
 */
export interface TangowSetup {
  /** Used only to reserve space for native window controls in the local setup UI. */
  platform: string;
  state: () => Promise<DesktopSetupState>;
  test: (url: string, access?: DesktopAccessCredentials | null) => Promise<DesktopReachability>;
  save: (
    setup: DesktopSetup,
    access?: DesktopAccessCredentials | null,
  ) => Promise<{ ok: boolean; error?: string }>;
  quit: () => Promise<void>;
}
