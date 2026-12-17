import { desktopBridge } from "./desktop";

/** Where a PDF opens: the preview dialog (desktop app), a new tab, or a download. */
export type PdfOpening = "dialog" | "tab" | "download";

export function pdfOpeningFor({
  desktop,
  viewerEnabled,
}: {
  desktop: boolean;
  viewerEnabled: boolean;
}): PdfOpening {
  if (desktop) return "dialog";
  return viewerEnabled ? "tab" : "download";
}

export function pdfOpening(): PdfOpening {
  return pdfOpeningFor({
    desktop: desktopBridge() !== undefined,
    viewerEnabled: navigator.pdfViewerEnabled !== false,
  });
}

/**
 * A blob URL for the viewer. The type is always PDF, never the file's own: bytes that are really
 * HTML then go to the PDF viewer, which does not run their script.
 */
export function pdfBlobUrl(bytes: Uint8Array): string {
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
}

/**
 * Opens a PDF in a new tab. The tab opens first, inside the click, so reading the bytes cannot
 * cost it the user gesture. Returns false when the browser blocked the tab.
 */
export async function openPdfInTab(load: () => Promise<Uint8Array>): Promise<boolean> {
  const tab = window.open("", "_blank");
  if (!tab) return false;
  // The PDF never gets a handle back on Tangow.
  tab.opener = null;
  try {
    const url = pdfBlobUrl(await load());
    tab.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch (error) {
    tab.close();
    throw error;
  }
}
