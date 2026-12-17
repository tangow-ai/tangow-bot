import { describe, expect, it } from "vitest";
import {
  fileTypeLabel,
  isPreviewablePdf,
  libraryPreviewFamily,
  libraryPreviewLines,
  libraryPreviewTable,
  libraryPreviewText,
  libraryPreviewTitle,
} from "./library-preview.js";

const kind = (mimeType: string, name = "file", isWidget = false) => ({ mimeType, name, isWidget });

describe("libraryPreviewFamily", () => {
  it("picks a family by kind, widgets first and unknown kinds last", () => {
    expect(libraryPreviewFamily(kind("text/html", "w.html", true))).toBe("widget");
    expect(libraryPreviewFamily(kind("image/png"))).toBe("photo");
    expect(libraryPreviewFamily(kind("text/markdown"))).toBe("paper");
    expect(libraryPreviewFamily(kind("application/pdf"))).toBe("paper");
    expect(libraryPreviewFamily(kind("text/csv"))).toBe("grid");
    expect(
      libraryPreviewFamily(
        kind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      ),
    ).toBe("grid");
    expect(libraryPreviewFamily(kind("application/x-unknown"))).toBe("other");
  });

  it("reads a generic file's extension", () => {
    expect(libraryPreviewFamily(kind("application/octet-stream", "notes.docx"))).toBe("paper");
    expect(libraryPreviewFamily(kind("application/octet-stream", "data.xlsx"))).toBe("grid");
    expect(libraryPreviewFamily(kind("application/octet-stream", "blob.bin"))).toBe("other");
  });

  it("reads text only from the kinds that are text", () => {
    expect(libraryPreviewText(kind("text/markdown"))).toBe("markdown");
    expect(libraryPreviewText(kind("text/csv; charset=utf-8"))).toBe("csv");
    expect(libraryPreviewText(kind("application/pdf"))).toBeNull();
  });
});

describe("libraryPreviewTitle", () => {
  it("takes the first heading, else the name without its extension", () => {
    expect(libraryPreviewTitle("q.md", "Intro\n\n## **Quarterly** report ##\nbody")).toBe(
      "Quarterly report",
    );
    expect(libraryPreviewTitle("brief.final.md", "no heading here")).toBe("brief.final");
    expect(libraryPreviewTitle("plan.pdf")).toBe("plan");
    expect(libraryPreviewTitle(".env")).toBe(".env");
  });
});

describe("libraryPreviewLines", () => {
  it("shows the words, never the Markdown, and not the title again", () => {
    const text =
      "# Quarterly report\n\n- **Revenue** is [up](https://x.test)\n\n## Costs\n\n> Costs held.\n";
    expect(libraryPreviewLines(text, "Quarterly report")).toEqual([
      { text: "Revenue is up", heading: false },
      { text: "Costs", heading: true },
      { text: "Costs held.", heading: false },
    ]);
    expect(libraryPreviewLines("a\nb\nc", "t", 2).map((line) => line.text)).toEqual(["a", "b"]);
  });
});

describe("libraryPreviewTable", () => {
  it("reads a header and a few rows, whichever the delimiter", () => {
    const table = libraryPreviewTable('name;qty;price;extra\n"Tea; green";2;3\nCoffee;1;4\n');
    expect(table).toEqual({
      header: ["name", "qty", "price"],
      rows: [
        ["Tea; green", "2", "3"],
        ["Coffee", "1", "4"],
      ],
    });
    expect(libraryPreviewTable("a,b\n1,2\n3,4\n5,6", 2)?.rows).toHaveLength(2);
    expect(libraryPreviewTable("  \n")).toBeNull();
  });
});

describe("fileTypeLabel", () => {
  it("names a file by its type, else by its extension, never by a raw MIME type", () => {
    expect(fileTypeLabel({ name: "checklist.pdf", mimeType: "application/pdf" })).toBe("PDF");
    expect(fileTypeLabel({ name: "notes.docx", mimeType: "application/octet-stream" })).toBe(
      "DOCX",
    );
    expect(fileTypeLabel({ name: "Checklist", mimeType: "application/pdf" })).toBe("PDF");
    expect(fileTypeLabel({ name: "Budget v2.1", mimeType: "application/pdf" })).toBe("PDF");
    expect(fileTypeLabel({ name: "plan.key", mimeType: "application/x-unknown" })).toBe("KEY");
    expect(fileTypeLabel({ name: "notes 12.05", mimeType: "application/x-unknown" })).toBeNull();
    expect(fileTypeLabel({ name: "mystery", mimeType: "application/x-unknown" })).toBeNull();
  });
});

describe("isPreviewablePdf", () => {
  it("knows a PDF by its type, or by its name when it is only bytes", () => {
    expect(isPreviewablePdf({ name: "plan", mimeType: "application/pdf" })).toBe(true);
    expect(isPreviewablePdf({ name: "plan.pdf", mimeType: "application/octet-stream" })).toBe(true);
    expect(isPreviewablePdf({ name: "plan.pdf", mimeType: "text/html" })).toBe(false);
    expect(isPreviewablePdf({ name: "plan.docx", mimeType: "application/octet-stream" })).toBe(
      false,
    );
  });
});
