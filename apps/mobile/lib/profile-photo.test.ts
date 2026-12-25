import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROFILE_PHOTO_MAX_LENGTH, profilePhotoDataUrl } from "./profile-photo.js";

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
  // Fresh module state for each test, as after a cold start.
  let photos: typeof import("./profile-photo.js");
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    photos = await import("./profile-photo.js");
  });
  afterEach(() => vi.useRealTimers());

  const offline = async () => Promise.reject(new Error("offline"));
  function slowRead() {
    let finish = (_image: string) => {};
    const image = new Promise<string>((resolve) => {
      finish = resolve;
    });
    return { read: () => image, finish };
  }

  it("reads again only once the last read is five minutes old", async () => {
    const read = vi.fn(async () => "ada");
    await photos.refreshProfilePhoto("ada", read);
    vi.advanceTimersByTime(5 * 60_000 - 1);
    await photos.refreshProfilePhoto("ada", read);
    expect(read).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await photos.refreshProfilePhoto("ada", read);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the poll", () => photos.refreshProfilePhoto("ada", async () => "ada")],
    ["the profile screen alone", async () => photos.setProfilePhoto("ada")],
  ])(
    "drops the previous person's photo set by %s even when the next read fails",
    async (_, show) => {
      await show();
      expect(photos.getProfilePhoto()).toBe("ada");
      await expect(photos.refreshProfilePhoto("grace", offline)).rejects.toThrow("offline");
      expect(photos.getProfilePhoto()).toBeNull();

      await photos.refreshProfilePhoto("grace", async () => "grace");
      expect(photos.getProfilePhoto()).toBe("grace");
    },
  );

  it("ignores the previous person's first read when it ends after the next person's poll", async () => {
    const adas = slowRead();
    const graces = slowRead();
    const reading = photos.refreshProfilePhoto("ada", adas.read);
    const next = photos.refreshProfilePhoto("grace", graces.read);
    adas.finish("ada");
    await reading;
    expect(photos.getProfilePhoto()).toBeNull();

    graces.finish("grace");
    await next;
    expect(photos.getProfilePhoto()).toBe("grace");
  });

  it.each([
    ["a profile read that found no session", () => photos.loadProfilePhoto(async () => null)],
    ["the previous person's late save", async () => photos.setProfilePhoto("ada")],
  ])("recovers at the next poll from %s", async (_, write) => {
    const read = async () => "grace";
    await photos.refreshProfilePhoto("grace", read);
    await write();
    expect(photos.getProfilePhoto()).not.toBe("grace");

    await photos.refreshProfilePhoto("grace", read);
    expect(photos.getProfilePhoto()).toBe("grace");
  });

  it("keeps a photo saved while an older read was on its way", async () => {
    const old = slowRead();
    const reading = photos.refreshProfilePhoto("ada", old.read);
    photos.setProfilePhoto("saved");
    old.finish("old");
    await reading;
    expect(photos.getProfilePhoto()).toBe("saved");
  });
});
