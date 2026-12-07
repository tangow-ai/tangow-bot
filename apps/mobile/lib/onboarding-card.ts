/** The card's full height, as a share of its width (10:9). */
const FULL_HEIGHT = 0.9;
/**
 * The clay in every scene sits between 21% and 89% of the scene's central square, so a card
 * shorter than this share of the square would cut it (the open box's lid, the bot's head): the
 * square shrinks instead, and the backdrop baked on either side of it fills the card's width.
 * The web stage keeps the same limit and focus (`packages/ui-web/src/onboarding.css`).
 */
const MIN_HEIGHT = 0.72;
/** Where the trim falls in the square: from MIN_HEIGHT up, the clay stays whole. */
const SCENE_FOCUS = 0.66;
/** The first bot's picker stands its cut-outs higher in the square than the plate photos. */
const PICKER_FOCUS = 0.55;

/** `imageTop` for the picker's focus instead of the plate's. */
export const pickerImageTop = (imageTop: number) => (imageTop * PICKER_FOCUS) / SCENE_FOCUS;

/**
 * The scene card's size on the onboarding frame. It spans the column (`width`) and takes the
 * height the column leaves under the wordmark (`above`), up to its full 10:9; until the viewport
 * and column are measured it shows full size. The 2:1 scene is `square` tall, its central square
 * `square` wide, shifted by `imageTop`.
 */
export function sceneCardSize({
  width,
  viewport,
  column,
  above,
}: {
  width: number;
  viewport: number;
  column: number;
  above: number;
}) {
  const fullHeight = width * FULL_HEIGHT;
  const room = Math.max(0, viewport - column - above);
  const height = viewport && column ? Math.min(fullHeight, room) : fullHeight;
  const square = Math.min(width, height / MIN_HEIGHT);
  return { width, height, square, imageTop: (height - square) * SCENE_FOCUS };
}
