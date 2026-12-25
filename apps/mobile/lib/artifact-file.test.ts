import { describe, expect, it } from "vitest";
import { artifactCacheFileName, artifactShareFileName } from "./artifact-file.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("artifactCacheFileName", () => {
  it("uses the server id instead of an untrusted display name", () => {
    expect(artifactCacheFileName("../artifact/one", "application/pdf")).toBe("___artifact_one.pdf");
    expect(artifactCacheFileName("markdown-one", "text/markdown")).toBe("markdown-one.md");
  });
});

describe("artifactShareFileName", () => {
  it("keeps the display name and its extension", () => {
    expect(artifactShareFileName("memo.docx", "art-1", DOCX)).toBe("memo.docx");
    expect(artifactShareFileName("Report.PDF", "art-1", "application/pdf")).toBe("Report.PDF");
    expect(artifactShareFileName("photo.jpeg", "art-1", "image/jpeg")).toBe("photo.jpeg");
    expect(artifactShareFileName("Board memo", "art-1", "application/pdf")).toBe("Board memo.pdf");
    expect(artifactShareFileName("Café « Q4 » été", "art-1", "application/pdf")).toBe(
      "Café « Q4 » été.pdf",
    );
  });

  it("never leaves a path separator or a leading dot in the name", () => {
    expect(artifactShareFileName("../../etc/passwd", "art-1", "text/plain")).toBe(
      "-..-etc-passwd.txt",
    );
    expect(artifactShareFileName("Q3/Q4: plan\n", "art-1", "text/markdown")).toBe("Q3-Q4- plan.md");
    expect(artifactShareFileName(".hidden.pdf", "art-1", "application/pdf")).toBe("hidden.pdf");
    expect(artifactShareFileName("x\u202efdp.exe", "art-1", DOCX)).toBe("x-fdp.exe");
  });

  it("falls back to the id when nothing of the name is left", () => {
    expect(artifactShareFileName("..", "art/1", "application/pdf")).toBe("art_1.pdf");
    expect(artifactShareFileName(". ..", "art-1", DOCX)).toBe("art-1");
    expect(artifactShareFileName("  ", "art-1", "text/plain")).toBe("art-1.txt");
  });

  it("shortens a long name without losing its extension or cutting a character in half", () => {
    const emoji = artifactShareFileName(`${"😀".repeat(100)}.pdf`, "art-1", "application/pdf");
    expect(emoji).toMatch(/^😀+\.pdf$/u);
    expect(new TextEncoder().encode(emoji).length).toBeLessThanOrEqual(255);

    const minutes = artifactShareFileName(
      `${"Compte rendu du comité ".repeat(12)}.docx`,
      "art-1",
      DOCX,
    );
    expect(minutes).toMatch(/^Compte rendu.*\.docx$/);
    expect(new TextEncoder().encode(minutes).length).toBeLessThanOrEqual(255);
  });
});
