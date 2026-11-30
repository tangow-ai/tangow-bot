import { describe, expect, it } from "vitest";
import { mcpSpaceSuffixes } from "./mcp.js";

describe("mcpSpaceSuffixes", () => {
  it("names each space once, the oldest keeping a shared name", () => {
    const space = (id: string, organizationName: string, name: string, personal = false) => ({
      id,
      organizationName,
      name,
      personal,
    });
    expect([
      ...mcpSpaceSuffixes([
        space("home0001", "Me", "Personal", true),
        space("acme0002", "Acme", "General"),
        space("acme0003", "ACME", "general"),
        space("kana0004", "株式会社", "営業"),
        space("snak0005", "My_Org", "Personal"),
      ]),
    ]).toEqual([
      ["home0001", "personal"],
      ["acme0002", "acme-general"],
      ["acme0003", "acme-general-0003"],
      ["kana0004", "space"],
      ["snak0005", "my-org-personal"],
    ]);
  });
});
