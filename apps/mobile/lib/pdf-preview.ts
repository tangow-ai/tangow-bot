/** What the PDF preview's WebView does with a navigation request: load it, hand it to the system, or refuse it. */
export type PdfNavigation = "allow" | "external" | "block";

const withoutFragment = (url: string) => url.split("#")[0];

/** Only the cached file itself loads in the WebView. A web link opens outside the app; nothing else goes anywhere. */
export function pdfNavigation(requestUrl: string, fileUri: string): PdfNavigation {
  if (withoutFragment(requestUrl) === withoutFragment(fileUri)) return "allow";
  return /^https?:\/\//i.test(requestUrl) ? "external" : "block";
}
