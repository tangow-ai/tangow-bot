/** What a preview never keeps: code, and elements that can reach the network or navigate. */
const DROPPED = "script, noscript, link, meta, base";

/**
 * The page a Library card draws for a widget, or null when the page has nothing to show without
 * running its code. The HTML is parsed into an inert document and only serialized back: its nodes
 * never enter the live page.
 */
export function widgetPreviewHtml(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const element of doc.querySelectorAll(DROPPED)) element.remove();
  const body = doc.body.cloneNode(true) as HTMLElement;
  for (const element of body.querySelectorAll("style, template")) element.remove();
  // The preview's policy paints inline images only, so a remote one alone leaves it blank.
  const shows =
    (body.textContent ?? "").trim() !== "" ||
    doc.body.querySelector('svg, img[src^="data:"]') !== null;
  if (!shows) return null;
  const page = doc.head.innerHTML + doc.body.innerHTML;
  // Markup that parses into a dropped element on a second read keeps the tile.
  return new DOMParser().parseFromString(page, "text/html").querySelector(DROPPED) ? null : page;
}
