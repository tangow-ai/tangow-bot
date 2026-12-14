import type { Rectangle } from "electron";

/** The page pads the 680 px bar by 40 on each side and below, room for its shadow. */
export const QUICK_BAR_WINDOW_WIDTH = 760;
/** The closed bar: its 56 px row inside the page's padding. */
export const QUICK_BAR_MIN_HEIGHT = 136;
/** The bar's top, as a share of the work area's height down from its top. */
const TOP_SHARE = 0.22;

/**
 * A floating, non-activating panel: it takes the keyboard over the app in front without
 * bringing Tangow's main window along. The page draws the bar and its shadow on a transparent
 * window, so the window has no frame, shadow or background of its own.
 */
export const QUICK_BAR_WINDOW_OPTIONS = {
  type: "panel",
  frame: false,
  transparent: true,
  backgroundColor: "#00000000",
  hasShadow: false,
  resizable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  skipTaskbar: true,
  show: false,
  width: QUICK_BAR_WINDOW_WIDTH,
  height: QUICK_BAR_MIN_HEIGHT,
} as const;

function sameRectangle(a: Rectangle, b: Rectangle) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function boundedHeight(height: number, workArea: Rectangle, top: number) {
  const room = workArea.y + workArea.height - top;
  return Math.max(QUICK_BAR_MIN_HEIGHT, Math.min(Math.ceil(height), room));
}

/** Centred on the work area, its top at 22 % of it, and never past its bottom edge. */
export function quickBarBounds(workArea: Rectangle, height: number): Rectangle {
  const y = workArea.y + Math.round(workArea.height * TOP_SHARE);
  return {
    x: workArea.x + Math.round((workArea.width - QUICK_BAR_WINDOW_WIDTH) / 2),
    y,
    width: QUICK_BAR_WINDOW_WIDTH,
    height: boundedHeight(height, workArea, y),
  };
}

/** The slice of Electron's `BrowserWindow` the bar drives. */
export interface QuickBarWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  getBounds(): Rectangle;
  setBounds(bounds: Rectangle): void;
  show(): void;
  focus(): void;
  hide(): void;
  destroy(): void;
}

/**
 * One window, made on the first press and then hidden rather than closed, so the page keeps its
 * draft. Each show places it on the display under the pointer, where it was last dragged on that
 * display or else at its default spot; the page's height then moves only its bottom edge.
 */
export class QuickBar<W extends QuickBarWindow> {
  #window: W | null = null;
  #height = QUICK_BAR_MIN_HEIGHT;
  #workArea: Rectangle | null = null;
  /** Where the person last dragged the bar, and the display it was dropped on. */
  #dragged: { workArea: Rectangle; x: number; y: number } | null = null;

  constructor(
    private readonly create: () => W,
    private readonly workAreaUnderPointer: () => Rectangle,
  ) {}

  get window(): W | null {
    return this.#window !== null && !this.#window.isDestroyed() ? this.#window : null;
  }

  toggle() {
    const current = this.window;
    if (current?.isVisible()) {
      current.hide();
      return;
    }
    const win = current ?? this.create();
    this.#window = win;
    const workArea = this.workAreaUnderPointer();
    this.#workArea = workArea;
    const dragged = this.#dragged;
    win.setBounds(
      dragged !== null && sameRectangle(dragged.workArea, workArea)
        ? {
            x: dragged.x,
            y: dragged.y,
            width: QUICK_BAR_WINDOW_WIDTH,
            height: boundedHeight(this.#height, workArea, dragged.y),
          }
        : quickBarBounds(workArea, this.#height),
    );
    win.show();
    win.focus();
  }

  hide() {
    this.window?.hide();
  }

  /** The person dropped the bar somewhere: it reopens there while it opens on that display. */
  moved() {
    const win = this.window;
    if (win === null) return;
    // The pointer is still over the bar, so the display under it is the one it was dropped on.
    const workArea = this.workAreaUnderPointer();
    const { x, y } = win.getBounds();
    this.#workArea = workArea;
    this.#dragged = { workArea, x, y };
  }

  resize(height: number) {
    if (!Number.isFinite(height)) return;
    this.#height = height;
    const win = this.window;
    if (win === null || this.#workArea === null) return;
    const { x, y, width } = win.getBounds();
    win.setBounds({ x, y, width, height: boundedHeight(height, this.#workArea, y) });
  }

  destroy() {
    this.window?.destroy();
    this.#window = null;
  }
}
