import { randomUUID } from "node:crypto";
import type { BrowserWindowConstructorOptions, Display, Rectangle } from "electron";
import { QUICK_BAR_WINDOW_OPTIONS } from "./quick-bar.js";

/** The widest pill, and 16 px on each side for its shadow. */
export const VOICE_PILL_MAX_WIDTH = 472;
const MIN_WIDTH = 96;
const MIN_HEIGHT = 56;
/** The tallest card of a silent bot, and the same room around it as the pill. */
export const VOICE_PILL_MAX_HEIGHT = 232;
/** How long macOS has to put the pill on the screen once Tangow is hidden. */
const ON_SCREEN_MS = 2_000;
/** A voice ends by itself after 30 minutes, so an honest page never reaches this. */
const HIDDEN_MAX_MS = 31 * 60_000;

/**
 * The quick bar's floating panel, except that it never takes the keyboard, even when pressed.
 * The page that opens it draws in it: it has no preload, so no way to call the desktop.
 */
const WINDOW_OPTIONS = {
  ...QUICK_BAR_WINDOW_OPTIONS,
  focusable: false,
  acceptFirstMouse: true,
  width: VOICE_PILL_MAX_WIDTH,
  height: MIN_HEIGHT,
  webPreferences: { preload: "", nodeIntegration: false, contextIsolation: true, sandbox: true },
};

/**
 * Of what the page asked for, only the contents Electron made for it: the features it passes to
 * `window.open` could set a minimum size, an opacity or a title.
 */
export function voicePillWindowOptions(opened: BrowserWindowConstructorOptions) {
  const { webContents } = opened as { webContents?: unknown };
  return { ...WINDOW_OPTIONS, webContents };
}

type PillDisplay = Pick<Display, "id" | "workArea">;

/** From the work area's corner to the middle of the pill's top edge. */
type Spot = { x: number; y: number };

type PillSize = Pick<Rectangle, "width" | "height">;

const PILL_SIZE: PillSize = { width: VOICE_PILL_MAX_WIDTH, height: MIN_HEIGHT };
const within = (least: number, asked: number, most: number) =>
  Math.max(least, Math.min(Math.ceil(asked), most));

/** The slice of Electron's `BrowserWindow` the pill drives. */
export interface VoicePillWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  getBounds(): Rectangle;
  setBounds(bounds: Rectangle): void;
  showInactive(): void;
  hide(): void;
  destroy(): void;
  /** macOS emits `show` and `hide` when the window comes on the screen and leaves it. */
  on(event: "show" | "hide" | "closed", listener: () => void): unknown;
}

/** A window that another app fully covers is still visible to Electron, so it is not hidden. */
export function windowHidden(
  win: { isDestroyed(): boolean; isVisible(): boolean; isMinimized(): boolean } | null,
) {
  return win === null || win.isDestroyed() || !win.isVisible() || win.isMinimized();
}

export interface VoicePillDesktop {
  behindAnotherApp(): boolean;
  /** Tangow's window is hidden, minimized or closed, not only covered by another app. */
  windowHidden(): boolean;
  displays(): PillDisplay[];
  appDisplay(): PillDisplay;
  displayOf(bounds: Rectangle): PillDisplay;
  /** A hidden window's page still draws 60 frames a second, so the pill is drawn only while shown. */
  tellPage(shown: boolean): void;
  /** The page opened the pill's window, as it does for each voice, or the window is gone. */
  voiceOn(on: boolean): void;
  /** Tangow is hidden without a pill on the screen. */
  pauseVoice(): void;
}

export function voicePillBounds(
  workArea: Rectangle,
  { width, height }: PillSize,
  spot?: Spot,
): Rectangle {
  const { x, y } = spot ?? { x: workArea.width / 2, y: 0 };
  const inside = (at: number, room: number) => Math.round(Math.max(0, Math.min(at, room)));
  return {
    x: workArea.x + inside(x - width / 2, workArea.width - width),
    y: workArea.y + inside(y, workArea.height - height),
    width,
    height,
  };
}

/**
 * The voice's pill over the other apps. The page opens its window while a voice is on, under a
 * name this process gives out for one use, and this process alone shows, places and sizes it.
 *
 * No pill, no voice: while Tangow is hidden, the voice goes on only as long as the pill is on
 * the screen. A hidden page cannot open another, so none keeps its window for ever.
 */
export class VoicePill<W extends VoicePillWindow> {
  #name: string | null = null;
  #window: W | null = null;
  #size = PILL_SIZE;
  #spots = new Map<number, Spot>();
  #droppedOn: number | null = null;
  /** Where this process last put the window, null while it does. */
  #placed: Rectangle | null = null;
  #onScreen = false;
  #offScreenTimer: NodeJS.Timeout | undefined;
  #hiddenTimer: NodeJS.Timeout | undefined;

  constructor(private readonly desktop: VoicePillDesktop) {}

  get window(): W | null {
    return this.#window !== null && !this.#window.isDestroyed() ? this.#window : null;
  }

  nextName() {
    this.#name = randomUUID();
    return this.#name;
  }

  /** Whether this is the one window the page may open. It takes the place of any other. */
  admits(url: string, frameName: string) {
    if (frameName !== this.#name || url !== "about:blank") return false;
    if (this.desktop.windowHidden()) {
      this.desktop.pauseVoice();
      return false;
    }
    this.close();
    return true;
  }

  adopt(win: W) {
    this.#window = win;
    this.#size = PILL_SIZE;
    this.#onScreen = false;
    const seen = (onScreen: boolean) => {
      if (this.#window !== win) return;
      this.#onScreen = onScreen;
      this.update();
    };
    win.on("show", () => seen(true));
    win.on("hide", () => seen(false));
    win.on("closed", () => {
      if (this.#window !== win) return;
      this.#window = null;
      this.desktop.voiceOn(false);
      this.update();
    });
    this.desktop.voiceOn(true);
    this.update();
  }

  /** To call whenever Tangow's window or the app in front changes, with or without a pill. */
  update() {
    const win = this.window;
    const hidden = this.desktop.windowHidden();
    const shown = hidden || this.desktop.behindAnotherApp();
    if (win !== null && win.isVisible() !== shown) {
      if (shown) {
        this.#place(win);
        win.showInactive();
      } else win.hide();
      this.desktop.tellPage(shown);
    }
    this.#pauseWithoutPill(hidden, win !== null);
  }

  /** The pill's own size, or its card's, asked by the page. False without a pill. */
  resize(width: number, height: number) {
    const win = this.window;
    if (win === null || !Number.isFinite(width) || !Number.isFinite(height)) return false;
    this.#size = {
      width: within(MIN_WIDTH, width, VOICE_PILL_MAX_WIDTH),
      height: within(MIN_HEIGHT, height, VOICE_PILL_MAX_HEIGHT),
    };
    this.#place(win);
    return true;
  }

  /** Every move lands here, this process's own included: only the person's is remembered. */
  moved() {
    const bounds = this.window?.getBounds();
    const placed = this.#placed;
    if (!bounds || !placed || (bounds.x === placed.x && bounds.y === placed.y)) return;
    const { id, workArea } = this.desktop.displayOf(bounds);
    this.#spots.set(id, {
      x: bounds.x + bounds.width / 2 - workArea.x,
      y: bounds.y - workArea.y,
    });
    this.#droppedOn = id;
  }

  close() {
    this.#name = null;
    this.window?.destroy();
  }

  #pauseWithoutPill(hidden: boolean, open: boolean) {
    const close = () => this.close();
    if (!hidden || !open || this.#onScreen) {
      clearTimeout(this.#offScreenTimer);
      this.#offScreenTimer = undefined;
    } else this.#offScreenTimer ??= setTimeout(close, ON_SCREEN_MS);
    if (!hidden || !open) {
      clearTimeout(this.#hiddenTimer);
      this.#hiddenTimer = undefined;
    } else this.#hiddenTimer ??= setTimeout(close, HIDDEN_MAX_MS);
    if (hidden && !open) this.desktop.pauseVoice();
  }

  #place(win: W) {
    const { id, workArea } =
      this.desktop.displays().find((display) => display.id === this.#droppedOn) ??
      this.desktop.appDisplay();
    // macOS tells of the move before `setBounds` returns, and may adjust the bounds it is given.
    this.#placed = null;
    win.setBounds(voicePillBounds(workArea, this.#size, this.#spots.get(id)));
    this.#placed = win.getBounds();
  }
}

/** The slice of Electron's `BrowserWindow` whose page opened the pill. */
export interface VoicePillOwner {
  webContents: {
    on(event: "did-navigate" | "render-process-gone" | "destroyed", listener: () => void): unknown;
    on(
      event: "did-fail-load",
      listener: (
        event: unknown,
        code: number,
        description: string,
        url: string,
        isMainFrame: boolean,
      ) => void,
    ): unknown;
  };
}

/** The pill never outlives the page that draws it, whatever that page does. */
export function closePillWithPage(owner: VoicePillOwner, close: () => void) {
  // Another document has replaced the page. A refused navigation or a download never gets there.
  owner.webContents.on("did-navigate", close);
  // So has an error page, as on a reload without a network: it emits no `did-navigate`.
  owner.webContents.on("did-fail-load", (_event, _code, _description, _url, isMainFrame) => {
    if (isMainFrame) close();
  });
  owner.webContents.on("render-process-gone", close);
  owner.webContents.on("destroyed", close);
}
