import { isPreviewablePdf } from "@tangow/core";
import { Platform } from "react-native";

/** iOS renders a PDF in its WebView; Android's WebView has none, so there a PDF stays a file for the share sheet. */
export function opensPdfInApp(object: { mimeType: string; name: string }): boolean {
  return Platform.OS === "ios" && isPreviewablePdf(object);
}

/** What the PDF preview's WebView does with a navigation request: load it, hand it to the system, or refuse it. */
export type PdfNavigation = "allow" | "external" | "block";

const withoutFragment = (url: string) => url.split("#")[0];

/** Only the cached file itself loads in the WebView. A web link opens outside the app; nothing else goes anywhere. */
export function pdfNavigation(requestUrl: string, fileUri: string): PdfNavigation {
  if (withoutFragment(requestUrl) === withoutFragment(fileUri)) return "allow";
  return /^https?:\/\//i.test(requestUrl) ? "external" : "block";
}
