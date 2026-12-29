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
 * Opens a PDF in a new tab. With a mouse the tab frames it under the file's name, not the blob's
 * random address; a touch browser goes to the PDF itself, since iOS Safari draws a framed PDF as
 * its first page alone. The tab opens first, inside the click, so reading the bytes cannot cost
 * it the user gesture. Returns false when the browser blocked the tab.
 */
export async function openPdfInTab(
  name: string,
  load: () => Promise<Uint8Array>,
): Promise<boolean> {
  const tab = window.open("", "_blank");
  if (!tab) return false;
  // The PDF never gets a handle back on Tangow.
  tab.opener = null;
  try {
    const url = pdfBlobUrl(await load());
    // The viewer has read the bytes by then; reloading the tab later shows nothing, which is fine.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (window.matchMedia("(pointer: coarse)").matches) {
      tab.location.href = url;
      return true;
    }
    const page = tab.document;
    page.title = name;
    page.body.style.margin = "0";
    const viewer = page.createElement("iframe");
    viewer.src = url;
    viewer.title = name;
    viewer.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
    page.body.append(viewer);
    return true;
  } catch (error) {
    tab.close();
    throw error;
  }
}
