import { useSyncExternalStore } from "react";

export const PROFILE_PHOTO_SIZE = 128;
// Mirrors the server guard in @tangow/auth: the photo rides in every session payload.
export const PROFILE_PHOTO_MAX_LENGTH = 32 * 1024;

export type ProfilePhotoEncoding =
  | { ok: true; dataUrl: string }
  | { ok: false; reason: "unreadable" | "too-large" };

/** Wraps the encoder's base64 in the data URL the server guard accepts. */
export function profilePhotoDataUrl(base64: string | null | undefined): ProfilePhotoEncoding {
  if (!base64) return { ok: false, reason: "unreadable" };
  const dataUrl = `data:image/webp;base64,${base64}`;
  if (dataUrl.length > PROFILE_PHOTO_MAX_LENGTH) return { ok: false, reason: "too-large" };
  return { ok: true, dataUrl };
}

const PROFILE_PHOTO_REFRESH_MS = 5 * 60_000;

let photo: string | null = null;
let lastRead: { userId: string; at: number } | null = null;
// Every write counts, so a read that started before a save or a sign-out is dropped.
let writes = 0;
const listeners = new Set<() => void>();

export function getProfilePhoto(): string | null {
  return photo;
}

/** Shared so a save on the account screen shows up on the inbox without a reload. */
export function setProfilePhoto(next: string | null): void {
  writes += 1;
  if (next === photo) return;
  photo = next;
  for (const listener of listeners) listener();
}

export function clearProfilePhoto(): void {
  lastRead = null;
  setProfilePhoto(null);
}

/** Resolves to whether the photo it read is the one now shown. */
export async function loadProfilePhoto(read: () => Promise<string | null>): Promise<boolean> {
  const before = writes;
  const next = await read();
  if (writes !== before) return false;
  setProfilePhoto(next);
  return true;
}

/** For the inbox poll: reads only for another person or once the last successful read is old. */
export async function refreshProfilePhoto(
  userId: string,
  read: () => Promise<string | null>,
): Promise<void> {
  if (lastRead && lastRead.userId !== userId) clearProfilePhoto();
  if (lastRead && Date.now() - lastRead.at < PROFILE_PHOTO_REFRESH_MS) return;
  if (await loadProfilePhoto(read)) lastRead = { userId, at: Date.now() };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useProfilePhoto(): string | null {
  return useSyncExternalStore(subscribe, getProfilePhoto, () => null);
}
