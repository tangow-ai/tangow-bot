import { describe, expect, it } from "vitest";
import {
  csvToMarkdownTable,
  fileTypeLabel,
  isPreviewablePdf,
  libraryPreviewFamily,
  libraryPreviewLines,
  libraryPreviewTable,
  libraryPreviewText,
  libraryPreviewTitle,
  opensInReader,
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

describe("opensInReader", () => {
  it("reads Markdown whatever its charset suffix or its bytes-only type, and a CSV as a table", () => {
    expect(opensInReader({ name: "n", mimeType: "text/markdown" }, false)).toBe(true);
    expect(opensInReader({ name: "n", mimeType: "text/markdown; charset=utf-8" }, false)).toBe(
      true,
    );
    expect(opensInReader({ name: "n.md", mimeType: "application/octet-stream" }, false)).toBe(true);
    expect(opensInReader({ name: "t.csv", mimeType: "text/csv" }, false)).toBe(true);
    expect(opensInReader({ name: "n.txt", mimeType: "text/plain" }, false)).toBe(false);
  });

  it("reads a PDF only where the platform does", () => {
    const pdf = { name: "plan.pdf", mimeType: "application/pdf" };
    expect(opensInReader(pdf, true)).toBe(true);
    expect(opensInReader(pdf, false)).toBe(false);
  });
});

describe("csvToMarkdownTable", () => {
  const note = (shown: number, total: number) => `First ${shown} of ${total}`;

  it("reads the delimiter from the first line and pads short rows", () => {
    expect(csvToMarkdownTable("a;b;c\n1;2\n", note)).toBe(
      "| a | b | c |\n| --- | --- | --- |\n| 1 | 2 |  |",
    );
    expect(csvToMarkdownTable("a\tb\n1\t2", note)).toContain("| 1 | 2 |");
    expect(csvToMarkdownTable("", note)).toBe("");
    expect(csvToMarkdownTable("a,b\n1,2,3", note)).toBe(
      "| a | b |  |\n| --- | --- | --- |\n| 1 | 2 | 3 |",
    );
  });

  it("keeps a quoted delimiter, line break and quote inside its cell", () => {
    const table = csvToMarkdownTable('name,note\n"Doe, Jo","line1\nline2 ""hi"""', note);
    expect(table.split("\n")).toEqual([
      "| name | note |",
      "| --- | --- |",
      '| Doe, Jo | line1 line2 "hi" |',
    ]);
  });

  it("reads a quote inside an unquoted field as text", () => {
    const table = csvToMarkdownTable('item,size,qty\nTV,55" screen,2\nPhone,6,3', note);
    expect(table.split("\n").slice(2)).toEqual(['| TV | 55" screen | 2 |', "| Phone | 6 | 3 |"]);
  });

  it("shows cell text literally", () => {
    const table = csvToMarkdownTable("a|b,c\n*bold* _x_ [l](u),- item\n1. one,<b>", note);
    expect(table).toContain("| a\\|b | c |");
    expect(table).toContain("| \\*bold\\* \\_x\\_ \\[l\\](u) | \\- item |");
    expect(table).toContain("| 1\\. one | \\<b\\> |");
    expect(csvToMarkdownTable("a\nAT&amp;T ~~x~~", note)).toContain("| AT\\&amp;T \\~\\~x\\~\\~ |");
  });

  it("says what was cut only when rows were cut", () => {
    const csv = "n\n1\n2\n3";
    expect(csvToMarkdownTable(csv, note, 2)).toMatch(/\| 2 \|\n\nFirst 2 of 3$/);
    expect(csvToMarkdownTable(csv, note, 3)).not.toContain("First");
    const long = ["n", ...Array.from({ length: 1001 }, (_, i) => String(i))].join("\n");
    expect(csvToMarkdownTable(long, note)).toMatch(/\| 999 \|\n\nFirst 1000 of 1001$/);
  });
});
