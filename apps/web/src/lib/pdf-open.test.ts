// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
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
  it("always types the blob as a PDF", async () => {
    let seen: Blob | undefined;
    URL.createObjectURL = (blob) => {
      seen = blob as Blob;
      return "blob:test";
    };
    expect(pdfBlobUrl(new TextEncoder().encode("<script>alert(1)</script>"))).toBe("blob:test");
    expect(seen?.type).toBe("application/pdf");
  });
});
