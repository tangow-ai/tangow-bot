/**
 * The app window that closing only hid, kept warm for a while and then destroyed. A voice still on
 * holds it, and the delay starts again once that voice has ended or paused.
 */
export class WarmWindow {
  #timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly ttlMs: number,
    private readonly held: () => boolean,
  ) {}

  closed(destroy: () => void) {
    this.reopened();
    this.#timer = setTimeout(() => {
      if (!this.held()) destroy();
    }, this.ttlMs);
  }

  reopened() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** Nothing holds the window any more. Also starts again a delay that ran out meanwhile. */
  released() {
    this.#timer?.refresh();
  }
}
