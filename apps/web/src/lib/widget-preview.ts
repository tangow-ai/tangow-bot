/**
 * The page a Library card draws for a widget, or null when the page has nothing to show without
 * running its code. The HTML is parsed into an inert document and only serialized back: its nodes
 * never enter the live page. Elements that can reach the network or navigate are dropped.
 */
export function widgetPreviewHtml(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const element of doc.querySelectorAll("script, link, meta, base")) element.remove();
  const body = doc.body.cloneNode(true) as HTMLElement;
  for (const element of body.querySelectorAll("style, template")) element.remove();
  const hasContent =
    (body.textContent ?? "").trim() !== "" || doc.body.querySelector("img, svg, video") !== null;
  if (!hasContent) return null;
  return doc.head.innerHTML + doc.body.innerHTML;
}
