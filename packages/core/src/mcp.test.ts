import { describe, expect, it } from "vitest";
import { deriveMcpSlug, mcpSpaceSuffix } from "./mcp.js";

describe("mcpSpaceSuffix", () => {
  it("names a space by itself alone, with no run of dashes", () => {
    const space = (id: string, organizationName: string, name: string, personal = false) =>
      mcpSpaceSuffix({ id, organizationName, name, personal });
    expect([
      space("home0001", "Me", "Personal", true),
      space("acme00a1", "Acme", "General"),
      space("acme00B2", "ACME", "general"),
      space("kana0004", "株式会社", "営業"),
      space("snak0005", "My_Org --", "-- Personal"),
      space("dash--06", "Acme", "General"),
    ]).toEqual([
      "personal",
      "acme-general-00a1",
      "acme-general-00b2",
      "0004",
      "my-org-personal-0005",
      "acme-general-06",
    ]);
  });
});

it("derives a server's slug with no double dash, which only a primary bot's names use", () => {
  expect(["Linear - Work", "notion--personal", "Ops -"].map(deriveMcpSlug)).toEqual([
    "linear-work",
    "notion-personal",
    "ops",
  ]);
});
