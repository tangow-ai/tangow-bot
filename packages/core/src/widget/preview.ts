/** What a preview never keeps: code, and elements that can reach the network, navigate or embed. */
const DROPPED = [
  "script",
  "noscript",
  "link",
  "meta",
  "base",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "portal",
];
/** The dropped elements that have content, removed up to their end tag or the end of the page. */
const WITH_CONTENT = ["script", "noscript", "iframe", "frameset", "object", "portal"];

/**
 * An opening tag's attributes, read past quoted values so a `>` inside one does not end it. A `<`
 * ends the read, so a hostile page costs one pass rather than one per tag.
 */
const ATTRIBUTES = `(?:"[^"<]*"|'[^'<]*'|[^'"<>])*`;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const PAIRED = new RegExp(
  `<(${WITH_CONTENT.join("|")})(?![\\w-])${ATTRIBUTES}(?:>[\\s\\S]*?(?:<\\/\\1\\s*>|$)|$)`,
  "gi",
);
const VOID = new RegExp(`<(?:${DROPPED.join("|")})(?![\\w-])${ATTRIBUTES}(?:>|$)`, "gi");
/** An event handler wherever an attribute can start: after a space, a slash or a closing quote. */
const HANDLER = `(?<=[\\s/"'])on[^\\s/>="']*\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]*)`;
/** Any opening of a dropped tag, spaced or not, or a handler: what survives keeps the icon. */
const SURVIVOR = new RegExp(`<\\s*(?:\\/\\s*)?(?:${DROPPED.join("|")})(?![\\w-])|${HANDLER}`, "i");
const HIDDEN = /<(style|template|title)(?![\w-])[\s\S]*?(?:<\/\1\s*>|$)/gi;
const TAG = new RegExp(`<[a-z/!?]${ATTRIBUTES}(?:>|$)`, "gi");
const PICTURE = /<svg(?![\w-])|<img(?![\w-])[^<>]*\ssrc\s*=\s*["']?\s*data:/i;

/** The width a widget page is laid out at before a card scales it down, on every surface. */
export const WIDGET_LAYOUT_WIDTH = 240;
/** How much of a widget a card reads: enough for a page and its styles. */
export const WIDGET_READ_BYTES = 256 * 1024;

/**
 * The page a Library card draws for a widget, or null when the page shows nothing without running
 * its code. Works on the text alone, for hosts without a DOM: it drops what a preview never keeps,
 * then reads the result again, and any dropped tag or handler left (split, spaced, hidden in an
 * attribute) keeps the icon rather than a cleverer pass.
 */
export function widgetPreviewPage(html: string): string | null {
  const page = html
    .replace(COMMENT, "")
    .replace(PAIRED, "")
    .replace(VOID, "")
    .replace(new RegExp(HANDLER, "gi"), "");
  if (SURVIVOR.test(page)) return null;
  const text = page.replace(HIDDEN, "");
  const shows =
    text
      .replace(TAG, "")
      .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
      .trim() !== "" || PICTURE.test(text);
  return shows ? page : null;
}
