import { ATTACHMENT_MAX_COUNT } from "@tangow/contracts";
import { expect, it, vi } from "vitest";
import { pickImages } from "./pick-attachments";

vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: (uri: string) => ({
      async renderAsync() {
        if (uri === "content://expired") throw new Error("Permission denied");
        return {
          width: 640,
          height: 480,
          saveAsync: async () => ({ uri: `file:///${uri.split("/").pop()}.jpg`, base64: "YWJj" }),
          release() {},
        };
      },
      release() {},
    }),
  },
}));

it("keeps a readable pasted image in the last slot despite rejected clipboard items", async () => {
  const { attachments, skipped } = await pickImages(ATTACHMENT_MAX_COUNT - 1, [
    {},
    { uri: "content://expired" },
    { uri: "content://photo" },
    { uri: "content://extra" },
  ]);
  expect(attachments).toMatchObject([
    {
      name: expect.stringMatching(/\.jpg$/),
      mimeType: "image/jpeg",
      contentBase64: "YWJj",
      previewUri: "file:///photo.jpg",
    },
  ]);
  expect(skipped.map((item) => item.reason)).toEqual([
    "unsupported type",
    "unsupported type",
    `max ${ATTACHMENT_MAX_COUNT} attachments`,
  ]);
});
