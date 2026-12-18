import { attachmentExtensionForMimeType } from "@tangow/core";

/** Keeps at most 60 characters, so even four-byte ones stay within iOS's 255-byte file name limit. */
const SHARE_NAME_MAX_CHARACTERS = 60;

export function safeArtifactId(artifactId: string): string {
  return artifactId.replace(/[^A-Za-z0-9_-]/g, "_") || "attachment";
}

export function artifactCacheFileName(artifactId: string, mimeType: string): string {
  return `${safeArtifactId(artifactId)}${attachmentExtensionForMimeType(mimeType)}`;
}

/**
 * The name a shared artifact leaves the app with: its own display name, which a bot wrote, made
 * safe as a single path segment and given its extension, so "Save to Files" keeps "memo.docx".
 */
export function artifactShareFileName(name: string, artifactId: string, mimeType: string): string {
  const extension = attachmentExtensionForMimeType(mimeType);
  const cleaned = name
    .trim()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it strips.
    .replace(/[/\\:\u0000-\u001f\u007f]/g, "-")
    .replace(/^\.+/, "");
  const stem =
    extension && cleaned.toLowerCase().endsWith(extension)
      ? cleaned.slice(0, -extension.length)
      : cleaned;
  const base = Array.from(stem).slice(0, SHARE_NAME_MAX_CHARACTERS).join("").trim();
  return base ? `${base}${extension}` : artifactCacheFileName(artifactId, mimeType);
}
