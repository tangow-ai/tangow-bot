import { describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({ Platform: platform }));

import { opensPdfInApp, pdfNavigation } from "./pdf-preview";

const file = "file:///cache/plan.pdf";

describe("pdfNavigation", () => {
  it("loads the cached file, a page anchor of it included", () => {
    expect(pdfNavigation(file, file)).toBe("allow");
    expect(pdfNavigation(`${file}#page=2`, file)).toBe("allow");
  });

  it("hands web links to the system and refuses everything else", () => {
    expect(pdfNavigation("https://example.com/a", file)).toBe("external");
    expect(pdfNavigation("http://example.com/a", file)).toBe("external");
    expect(pdfNavigation("file:///cache/other.pdf", file)).toBe("block");
    expect(pdfNavigation("javascript:alert(1)", file)).toBe("block");
    expect(pdfNavigation("tel:+33100000000", file)).toBe("block");
  });
});

describe("opensPdfInApp", () => {
  it("previews a PDF on iOS and leaves it to the share sheet on Android, whose WebView has no viewer", () => {
    const pdf = { name: "plan.pdf", mimeType: "application/pdf" };
    expect(opensPdfInApp(pdf)).toBe(true);
    expect(opensPdfInApp({ name: "notes.md", mimeType: "text/markdown" })).toBe(false);
    platform.OS = "android";
    expect(opensPdfInApp(pdf)).toBe(false);
    platform.OS = "ios";
  });
});
