import { ATTACHMENT_MAX_BYTES } from "@tangow/contracts";
import { inferAttachmentMimeType } from "@tangow/core";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import type { PickedAttachment, PickSkip } from "./pick-attachments-filter.js";
import { filterPickedAttachments } from "./pick-attachments-filter.js";

export type { PickedAttachment, PickSkip } from "./pick-attachments-filter.js";

async function readUriAsBase64(uri: string): Promise<{ contentBase64: string; size: number }> {
  const file = new File(uri);
  const knownSize = file.info().size;
  if (typeof knownSize === "number" && knownSize > ATTACHMENT_MAX_BYTES) {
    return { contentBase64: "", size: knownSize };
  }
  const contentBase64 = await file.base64();
  const size = knownSize ?? Math.floor((contentBase64.length * 3) / 4);
  return { contentBase64, size };
}

/** The server shrinks model images to 1568 px anyway; a little more keeps zoomed text legible. */
const PHOTO_MAX_SIDE = 2048;

export type PastedImage = { uri?: string };

type Photo = PastedImage & { fileName?: string | null; assetId?: string | null };

/**
 * The camera hands back a full-size JPEG at maximum quality, often over the attachment limit, and
 * the library hands back iPhone photos as HEIC, which no model reads: every photo leaves as a
 * JPEG within `PHOTO_MAX_SIDE`. A photo that cannot be decoded comes back without a type, so the
 * filter skips it alone.
 */
async function photoCandidate(asset: Photo, fallbackName: string) {
  const name = `${(asset.fileName ?? fallbackName).replace(/\.[^.]*$/, "")}.jpg`;
  const unsupported = { name, mimeType: null, size: 0, contentBase64: "" };
  if (!asset.uri) return unsupported;
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    // Clipboard items lack dimensions. Measure the decoded image after orientation correction.
    let image = await context.renderAsync();
    try {
      const { width, height } = image;
      if (Math.max(width, height) > PHOTO_MAX_SIDE) {
        context.resize(width >= height ? { width: PHOTO_MAX_SIDE } : { height: PHOTO_MAX_SIDE });
        const resized = await context.renderAsync();
        image.release();
        image = resized;
      }
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
      const contentBase64 = saved.base64 ?? "";
      return {
        name,
        mimeType: contentBase64 ? "image/jpeg" : null,
        size: Math.floor((contentBase64.length * 3) / 4),
        contentBase64,
        previewUri: saved.uri,
      };
    } finally {
      image.release();
    }
  } catch {
    return unsupported;
  } finally {
    context.release();
  }
}

export async function pickFromLibrary(existingCount = 0): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    quality: 1,
  });
  if (result.canceled) return { attachments: [], skipped: [] };
  return pickImages(existingCount, result.assets);
}

export async function pickImages(existingCount: number, images: Photo[]) {
  // One at a time: decoding several full-size photos at once can exhaust the phone's memory.
  const candidates = [];
  for (const [index, asset] of images.entries()) {
    const name = `photo-${asset.assetId ?? `${Date.now()}-${index}`}`;
    candidates.push(await photoCandidate(asset, name));
  }
  return filterPickedAttachments(existingCount, candidates);
}

export async function takePhoto(existingCount = 0): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    return { attachments: [], skipped: [{ name: "camera", reason: "permission denied" }] };
  }
  const result = await ImagePicker.launchCameraAsync({ quality: 1 });
  if (result.canceled) return { attachments: [], skipped: [] };
  const asset = result.assets[0];
  if (!asset) return { attachments: [], skipped: [] };
  return filterPickedAttachments(existingCount, [
    await photoCandidate(asset, `photo-${Date.now()}`),
  ]);
}

export async function pickDocuments(existingCount = 0): Promise<{
  attachments: PickedAttachment[];
  skipped: PickSkip[];
}> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return { attachments: [], skipped: [] };
  const assets = result.assets ?? [];
  const candidates = await Promise.all(
    assets.map(async (asset) => {
      const name = asset.name ?? "file";
      const mimeType = inferAttachmentMimeType(name, asset.mimeType ?? undefined);
      const { contentBase64, size } = await readUriAsBase64(asset.uri);
      return { name, mimeType, size, contentBase64 };
    }),
  );
  return filterPickedAttachments(existingCount, candidates);
}
