import { attachmentExtensionForMimeType, inferAttachmentMimeType } from "@tangow/core";

/** Well within the 255-byte file name limit of iOS and Android. */
const SHARE_NAME_MAX_BYTES = 200;
/** Longer than this after its last dot, a name has no extension, just a dot in its words. */
const EXTENSION_MAX_CHARACTERS = 10;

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
  const cleaned = name
    .trim()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control and direction characters are what it strips.
    .replace(/[/\\:\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "-")
    .replace(/^[\s.]+/, "");
  const dot = cleaned.lastIndexOf(".");
  const ownExtension =
    dot > 0 && cleaned.length - dot <= EXTENSION_MAX_CHARACTERS ? cleaned.slice(dot) : "";
  const typeExtension = attachmentExtensionForMimeType(mimeType);
  // The name's own extension stays when it says the same type, or when the type has no known one.
  const keepsOwn =
    ownExtension !== "" && (!typeExtension || inferAttachmentMimeType(cleaned) === mimeType);
  const extension = keepsOwn ? ownExtension : typeExtension;
  const stem = trimToBytes(
    keepsOwn ? cleaned.slice(0, dot) : cleaned,
    SHARE_NAME_MAX_BYTES - utf8Length(extension),
  ).trimEnd();
  return stem ? `${stem}${extension}` : artifactCacheFileName(artifactId, mimeType);
}

const encoder = new TextEncoder();

function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

/** Cuts whole characters, never half of one, so the result fits in `bytes`. */
function trimToBytes(text: string, bytes: number): string {
  let kept = "";
  for (const character of text) {
    if (utf8Length(kept + character) > bytes) break;
    kept += character;
  }
  return kept;
}
