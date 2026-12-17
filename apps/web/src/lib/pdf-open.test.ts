// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfBlobUrl, pdfOpeningFor } from "./pdf-open";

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
