import { plainText } from "./plain-text.js";

/** How a Library card draws its object, by the object's kind. */
export type LibraryPreviewFamily = "paper" | "grid" | "photo" | "widget" | "other";

/** What of a file a card may read: only text is cheap to read, and only a few KB of it. */
export type LibraryPreviewText = "markdown" | "plain" | "csv";

type Previewable = { isWidget?: boolean; mimeType: string; name: string };

const PAPER_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/rtf",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const GRID_TYPES = new Set([
  "text/csv",
  "application/vnd.ms-excel",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const EXTENSION_TYPES: Record<string, string> = {
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** A file's type: its own, or its extension's when it is only said to be bytes. */
function typeOf({ mimeType, name }: Previewable): string {
  const type = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (type && type !== "application/octet-stream") return type;
  return EXTENSION_TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? type;
}

/**
 * A file's kind as a person names it, "PDF" or "DOCX": its known type's extension, else its own
 * extension; null when neither says, so a card shows only the size rather than a raw MIME type.
 */
export function fileTypeLabel(object: Previewable): string | null {
  const type = typeOf(object);
  const known = Object.keys(EXTENSION_TYPES).find((key) => EXTENSION_TYPES[key] === type);
  if (known) return known.toUpperCase();
  // A suffix with no letter is a version or a date ("Budget v2.1"), not a kind.
  const extension = /\.([a-z0-9]*[a-z][a-z0-9]*)$/i.exec(object.name)?.[1];
  return extension && extension.length <= 5 ? extension.toUpperCase() : null;
}

/** Whether a file opens in the platform's own PDF viewer: by its type, or its name when it is only bytes. */
export function isPreviewablePdf(object: Previewable): boolean {
  return typeOf(object) === "application/pdf";
}

/** Whether a file opens in the Markdown reader: Markdown, a CSV as a table, or a PDF where the platform reads it in the reader. */
export function opensInReader(object: Previewable, pdfInReader: boolean): boolean {
  const text = libraryPreviewText(object);
  return text === "markdown" || text === "csv" || (pdfInReader && isPreviewablePdf(object));
}

/** A widget is a static card: its script must not run before the viewer opens it. */
export function libraryPreviewFamily(object: Previewable): LibraryPreviewFamily {
  if (object.isWidget) return "widget";
  const type = typeOf(object);
  if (type.startsWith("image/")) return "photo";
  if (GRID_TYPES.has(type)) return "grid";
  if (type.startsWith("text/") || PAPER_TYPES.has(type)) return "paper";
  return "other";
}

/** The text a card may read from the object's first bytes, if its kind has any. */
export function libraryPreviewText(object: Previewable): LibraryPreviewText | null {
  const type = typeOf(object);
  if (type === "text/markdown") return "markdown";
  if (type === "text/csv") return "csv";
  return type === "text/plain" ? "plain" : null;
}

/** The first Markdown heading, else the file name without its extension. */
export function libraryPreviewTitle(name: string, markdown?: string | null): string {
  const heading = markdown?.match(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/m)?.[1];
  const plain = heading ? plainText(heading) : "";
  return plain || name.replace(/\.[^./]+$/, "") || name;
}

/** How much of a file a card reads: enough for its few lines or rows. */
export const LIBRARY_PREVIEW_CHARS = 4000;

export type LibraryPreviewLine = { text: string; heading: boolean };

/**
 * The first lines of a text as a reader sees them, without the title already shown above; a
 * Markdown heading stays a heading, so the sheet reads as a page rather than a list.
 */
export function libraryPreviewLines(text: string, title: string, max = 8): LibraryPreviewLine[] {
  const lines: LibraryPreviewLine[] = [];
  for (const raw of text.slice(0, LIBRARY_PREVIEW_CHARS).split(/\r?\n/)) {
    const line = plainText(raw);
    if (line && line !== title) lines.push({ text: line, heading: /^ {0,3}#{1,6}[ \t]/.test(raw) });
    if (lines.length === max) break;
  }
  return lines;
}

/** The delimiter of a CSV, chosen on its first line. */
function csvDelimiter(csv: string): string {
  const first = csv.split(/\r?\n/, 1)[0] ?? "";
  return [",", ";", "\t"].reduce((best, d) =>
    first.split(d).length > first.split(best).length ? d : best,
  );
}

/**
 * A CSV's records, quotes resolved; a quoted line break becomes a space and blank lines are
 * dropped. A quote opens a quoted field only at the field's start: elsewhere (`55" screen`) it is
 * text, so one stray quote cannot swallow the rest of the file.
 */
function parseCsv(csv: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  let wasQuoted = false;
  const endCell = () => {
    record.push(cell.trim());
    cell = "";
    wasQuoted = false;
  };
  const endRecord = () => {
    endCell();
    if (record.some(Boolean)) records.push(record);
    record = [];
  };
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    const lineBreak = char === "\n" || char === "\r";
    if (lineBreak && char === "\r" && csv[i + 1] === "\n") i++;
    if (char === '"' && quoted) {
      if (csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && !wasQuoted && cell.trim() === "") {
      quoted = true;
      wasQuoted = true;
      cell = "";
    } else if (lineBreak) {
      if (quoted) cell += " ";
      else endRecord();
    } else if (char === delimiter && !quoted) endCell();
    else cell += char;
  }
  endRecord();
  return records;
}

/** A table's header and its first rows, from the start of a CSV. */
export function libraryPreviewTable(
  csv: string,
  rows = 5,
  columns = 3,
): { header: string[]; rows: string[][] } | null {
  const head = csv.slice(0, LIBRARY_PREVIEW_CHARS);
  const [header, ...body] = parseCsv(head, csvDelimiter(head))
    .slice(0, rows + 1)
    .map((record) => record.slice(0, columns));
  return header ? { header, rows: body } : null;
}

/** A cell's text made literal in a GFM table: no emphasis, link, tag, list or column break. */
function markdownCell(text: string): string {
  return text
    .replace(/[\\|*_`~&[\]<>#]/g, "\\$&")
    .replace(/^[-+]/, "\\$&")
    .replace(/^(\d+)\./, "$1\\.");
}

/**
 * A whole CSV as a GFM table, so the Markdown viewer reads it. The first line is the header, every
 * row is padded to the widest one, and only the first `maxRows` rows are kept: `truncated` words what
 * follows then, so the app owns the translation. An empty CSV is an empty string.
 */
export function csvToMarkdownTable(
  csv: string,
  truncated: (shown: number, total: number) => string,
  maxRows = 1000,
): string {
  const [header, ...body] = parseCsv(csv, csvDelimiter(csv));
  if (!header) return "";
  const shown = body.slice(0, maxRows);
  // The widest row sets the columns, so a row longer than the header keeps its extra cells.
  const width = Math.max(1, header.length, ...shown.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => markdownCell(cells[i] ?? "")).join(" | ")} |`;
  const table = [
    line(header),
    `| ${Array.from({ length: width }, () => "---").join(" | ")} |`,
    ...shown.map(line),
  ].join("\n");
  return body.length > shown.length ? `${table}\n\n${truncated(shown.length, body.length)}` : table;
}
