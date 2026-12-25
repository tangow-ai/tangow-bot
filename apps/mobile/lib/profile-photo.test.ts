import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearProfilePhoto,
  getProfilePhoto,
  PROFILE_PHOTO_MAX_LENGTH,
  profilePhotoDataUrl,
  refreshProfilePhoto,
  setProfilePhoto,
} from "./profile-photo.js";

describe("profilePhotoDataUrl", () => {
  it("builds a WebP data URL the server guard accepts", () => {
    expect(profilePhotoDataUrl("aGVsbG8=")).toEqual({
      ok: true,
      dataUrl: "data:image/webp;base64,aGVsbG8=",
    });
  });

  it("reports an encoder that returned nothing", () => {
    expect(profilePhotoDataUrl(null)).toEqual({ ok: false, reason: "unreadable" });
    expect(profilePhotoDataUrl("")).toEqual({ ok: false, reason: "unreadable" });
  });

  it("rejects a photo the session payload could not carry", () => {
    const oversize = "a".repeat(PROFILE_PHOTO_MAX_LENGTH);
    expect(profilePhotoDataUrl(oversize)).toEqual({ ok: false, reason: "too-large" });
  });

  it("accepts a photo that exactly fills the cap", () => {
    const prefix = "data:image/webp;base64,".length;
    const exact = "a".repeat(PROFILE_PHOTO_MAX_LENGTH - prefix);
    expect(profilePhotoDataUrl(exact).ok).toBe(true);
  });
});

describe("refreshProfilePhoto", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearProfilePhoto();
  });
  afterEach(() => vi.useRealTimers());

  it("reads again only once the last read is five minutes old", async () => {
    const read = vi.fn(async () => "ada");
    await refreshProfilePhoto("ada", read);
    vi.advanceTimersByTime(5 * 60_000 - 1);
    await refreshProfilePhoto("ada", read);
    expect(read).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await refreshProfilePhoto("ada", read);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("drops the previous person's photo even when the next read fails, then retries", async () => {
    await refreshProfilePhoto("ada", async () => "ada");
    await expect(
      refreshProfilePhoto("grace", async () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
    expect(getProfilePhoto()).toBeNull();

    await refreshProfilePhoto("grace", async () => "grace");
    expect(getProfilePhoto()).toBe("grace");
  });

  it("keeps a photo saved while an older read was on its way", async () => {
    let finish = (_image: string) => {};
    const reading = refreshProfilePhoto(
      "ada",
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    setProfilePhoto("saved");
    finish("old");
    await reading;
    expect(getProfilePhoto()).toBe("saved");
  });
});
