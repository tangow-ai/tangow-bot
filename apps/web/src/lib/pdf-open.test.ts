// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { openPdfInTab, pdfBlobUrl, pdfOpeningFor } from "./pdf-open";

describe("pdfOpeningFor", () => {
  it("shows a PDF in the dialog on the desktop app, in a tab on the web, else downloads it", () => {
    expect(pdfOpeningFor({ desktop: true, viewerEnabled: true })).toBe("dialog");
    expect(pdfOpeningFor({ desktop: true, viewerEnabled: false })).toBe("dialog");
    expect(pdfOpeningFor({ desktop: false, viewerEnabled: true })).toBe("tab");
    expect(pdfOpeningFor({ desktop: false, viewerEnabled: false })).toBe("download");
  });
});

describe("pdfBlobUrl", () => {
  afterEach(() => vi.restoreAllMocks());

  it("always types the blob as a PDF", () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    expect(pdfBlobUrl(new TextEncoder().encode("<script>alert(1)</script>"))).toBe("blob:test");
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: "application/pdf" }));
  });
});

describe("openPdfInTab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const openWith = async (coarse: boolean) => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf");
    // jsdom has no matchMedia.
    vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
    const tab = {
      opener: window,
      location: { href: "about:blank" },
      document: document.implementation.createHTMLDocument(""),
      close: vi.fn(),
    };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    await openPdfInTab("Winter.pdf", async () => new Uint8Array([1]));
    return tab;
  };

  it("frames the PDF under its name for a mouse", async () => {
    const tab = await openWith(false);
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe("about:blank");
    expect(tab.document.title).toBe("Winter.pdf");
    expect(tab.document.querySelector("iframe")?.src).toBe("blob:pdf");
  });

  // iOS Safari draws a framed PDF as its first page alone.
  it("goes to the PDF itself on a touch screen", async () => {
    const tab = await openWith(true);
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe("blob:pdf");
    expect(tab.document.querySelector("iframe")).toBeNull();
  });
});
