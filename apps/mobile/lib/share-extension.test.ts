import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHARE_TOKENS_SWIFT_PATH, shareTokensSwift } from "./share-extension-tokens";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("iOS share extension", () => {
  it("draws with the current design tokens", () => {
    expect(
      read(SHARE_TOKENS_SWIFT_PATH),
      "Run `pnpm --filter @tangow/mobile generate:share-tokens` after changing a token.",
    ).toBe(shareTokensSwift());
  });
});
