/** The clay scenes are drawn at 10:9. */
const SCENE_RATIO = 10 / 9;
/**
 * A short screen first trims the backdrop around the clay and keeps the card as wide as the
 * screen; only below 10:6.1 would the trim reach the clay, so the card narrows instead.
 */
const TRIMMED_RATIO = 10 / 6.1;
/** Where the trim falls: mostly from the top, so the clay on the table stays whole. */
const SCENE_FOCUS = 0.8;
const CARD_INSET = 16;

/**
 * The scene card's size on the onboarding frame. It takes the height the column leaves under
 * the wordmark (`above`), up to its full 10:9 at screen width; until the viewport and column
 * are measured it shows full size. The image keeps 10:9 inside the card, cropped by `imageTop`.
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
  const fullWidth = width - 2 * CARD_INSET;
  const fullHeight = fullWidth / SCENE_RATIO;
  const room = Math.max(0, viewport - column - above);
  const height = viewport && column ? Math.min(fullHeight, room) : fullHeight;
  const cardWidth = Math.min(fullWidth, height * TRIMMED_RATIO);
  const imageHeight = cardWidth / SCENE_RATIO;
  return {
    width: cardWidth,
    height,
    imageHeight,
    imageTop: (height - imageHeight) * SCENE_FOCUS,
  };
}
