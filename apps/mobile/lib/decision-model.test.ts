import { describe, expect, it } from "vitest";
import { decisionModelValue } from "./decision-model";

const catalog = [
  { provider: "openrouter", providerName: "OpenRouter", id: "other", label: "Other", billing: "" },
];
const config = { provider: "openrouter", updatedAt: "2026-12-13T00:00:00Z" };

describe("decision model value", () => {
  it.each(["modelId", "model"])("shows the model saved under %s", (key) => {
    const settings = { [key]: "chosen" };
    expect(decisionModelValue({ ...config, settings }, catalog)).toBe("chosen");
  });

  it("uses the provider name when the space has no explicit model", () => {
    expect(decisionModelValue({ ...config, settings: {} }, catalog)).toBe("OpenRouter");
  });

  it("shows missing setup when there is no configuration", () => {
    expect(decisionModelValue(null, catalog)).toBe("Not set up");
  });
});
