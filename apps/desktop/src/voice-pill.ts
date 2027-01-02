import { randomUUID } from "node:crypto";
import type { BrowserWindowConstructorOptions, Display, Rectangle } from "electron";
import { QUICK_BAR_WINDOW_OPTIONS } from "./quick-bar.js";

/** The widest pill, and 16 px on each side for its shadow. */
export const VOICE_PILL_MAX_WIDTH = 432;
const MIN_WIDTH = 96;
const HEIGHT = 56;

/**
 * The quick bar's floating panel, except that it never takes the keyboard, even when pressed.
 * The page that opens it draws in it: it has no preload, so no way to call the desktop.
 */
const WINDOW_OPTIONS = {
  ...QUICK_BAR_WINDOW_OPTIONS,
  focusable: false,
  acceptFirstMouse: true,
  width: VOICE_PILL_MAX_WIDTH,
  height: HEIGHT,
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

/** The slice of Electron's `BrowserWindow` the pill drives. */
export interface VoicePillWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  getBounds(): Rectangle;
  setBounds(bounds: Rectangle): void;
  showInactive(): void;
  hide(): void;
  destroy(): void;
}

export interface VoicePillDesktop {
  /** Another app is in front, and Tangow's window is neither hidden nor minimized. */
  behindAnotherApp(): boolean;
  displays(): PillDisplay[];
  appDisplay(): PillDisplay;
  displayOf(bounds: Rectangle): PillDisplay;
  /** A hidden window's page still draws 60 frames a second, so the pill is drawn only while shown. */
  tellPage(shown: boolean): void;
}

export function voicePillBounds(workArea: Rectangle, width: number, spot?: Spot): Rectangle {
  const { x, y } = spot ?? { x: workArea.width / 2, y: 0 };
  const inside = (at: number, room: number) => Math.round(Math.max(0, Math.min(at, room)));
  return {
    x: workArea.x + inside(x - width / 2, workArea.width - width),
    y: workArea.y + inside(y, workArea.height - HEIGHT),
    width,
    height: HEIGHT,
  };
}

/**
 * The voice's pill over the other apps. The page opens its window while a voice is on, under a
 * name this process gives out for one use, and this process alone shows, places and sizes it.
 */
export class VoicePill<W extends VoicePillWindow> {
  #name: string | null = null;
  #window: W | null = null;
  #width = VOICE_PILL_MAX_WIDTH;
  #spots = new Map<number, Spot>();
  #droppedOn: number | null = null;
  /** Where this process last put the window, null while it does. */
  #placed: Rectangle | null = null;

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
    this.close();
    return true;
  }

  adopt(win: W) {
    this.#window = win;
    this.#width = VOICE_PILL_MAX_WIDTH;
    this.update();
  }

  update() {
    const win = this.window;
    const shown = this.desktop.behindAnotherApp();
    if (win === null || win.isVisible() === shown) return;
    if (shown) {
      this.#place(win);
      win.showInactive();
    } else win.hide();
    this.desktop.tellPage(shown);
  }

  /** The pill's own width, asked by the page. False without a pill. */
  resize(width: number) {
    const win = this.window;
    if (win === null || !Number.isFinite(width)) return false;
    this.#width = Math.max(MIN_WIDTH, Math.min(Math.ceil(width), VOICE_PILL_MAX_WIDTH));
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
    this.#window = null;
  }

  #place(win: W) {
    const { id, workArea } =
      this.desktop.displays().find((display) => display.id === this.#droppedOn) ??
      this.desktop.appDisplay();
    // macOS tells of the move before `setBounds` returns, and may adjust the bounds it is given.
    this.#placed = null;
    win.setBounds(voicePillBounds(workArea, this.#width, this.#spots.get(id)));
    this.#placed = win.getBounds();
  }
}

/** The slice of Electron's `BrowserWindow` whose page opened the pill. */
export interface VoicePillOwner {
  on(event: "hide" | "minimize", listener: () => void): unknown;
  isVisible(): boolean;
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
  // macOS also emits `hide` when another app fully covers the window, which is still visible then.
  owner.on("hide", () => {
    if (!owner.isVisible()) close();
  });
  owner.on("minimize", close);
  // Another document has replaced the page. A refused navigation or a download never gets there.
  owner.webContents.on("did-navigate", close);
  // So has an error page, as on a reload without a network: it emits no `did-navigate`.
  owner.webContents.on("did-fail-load", (_event, _code, _description, _url, isMainFrame) => {
    if (isMainFrame) close();
  });
  owner.webContents.on("render-process-gone", close);
  owner.webContents.on("destroyed", close);
}
