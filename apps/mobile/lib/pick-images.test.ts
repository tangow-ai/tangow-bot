import { ATTACHMENT_MAX_COUNT } from "@tangow/contracts";
import { expect, it, vi } from "vitest";
import { pickImages } from "./pick-attachments";

vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(private uri: string) {}
    info() {
      if (this.uri === "content://expired") throw new Error("Permission denied");
      return { size: 3 };
    }
    async base64() {
      return "YWJj";
    }
  },
}));

it("keeps a readable pasted image in the last slot despite rejected clipboard items", async () => {
  const { attachments, skipped } = await pickImages(ATTACHMENT_MAX_COUNT - 1, [
    { uri: "content://expired", mimeType: "image/png" },
    { uri: "content://vector", mimeType: "image/svg+xml" },
    { uri: "content://photo", mimeType: "image/png" },
    { uri: "content://extra", mimeType: "image/jpeg" },
  ]);
  expect(attachments).toMatchObject([
    {
      name: expect.stringMatching(/\.png$/),
      mimeType: "image/png",
      contentBase64: "YWJj",
      previewUri: "content://photo",
    },
  ]);
  expect(skipped.map((item) => item.reason)).toEqual([
    "unsupported type",
    "unsupported type",
    `max ${ATTACHMENT_MAX_COUNT} attachments`,
  ]);
});
