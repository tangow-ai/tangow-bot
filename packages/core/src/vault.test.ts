import type { VaultList } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { filterVault, vaultInitial } from "./vault.js";

const key = (name: string, origin: string) => ({
  name,
  origin,
  auth: { type: "bearer" as const },
  bots: "all" as const,
  userIds: [],
  space: false,
});

describe("vaultInitial", () => {
  it("takes the first letter of the site, skipping an api. prefix", () => {
    expect(vaultInitial(key("github", "https://api.github.com"))).toBe("G");
    expect(vaultInitial(key("stripe", "https://stripe.com"))).toBe("S");
    expect(vaultInitial(key("apify", "https://apify.com"))).toBe("A");
  });
});

describe("filterVault", () => {
  const vault: VaultList = {
    mine: [key("github", "https://api.github.com"), key("stripe", "https://api.stripe.com")].map(
      (item) => ({ ...item, otherOrigins: [], instructions: null }),
    ),
    shared: [{ ...key("linear", "https://api.linear.app"), allBots: true, ownerName: "Ada" }],
  };

  it("keeps the keys whose name, site or owner contains the query", () => {
    expect(filterVault(vault, " GitHub ")).toEqual({ mine: [vault.mine[0]], shared: [] });
    expect(filterVault(vault, "ada")).toEqual({ mine: [], shared: [vault.shared[0]] });
  });

  it("finds nothing for a query no key matches", () => {
    expect(filterVault(vault, "gitlab")).toEqual({ mine: [], shared: [] });
  });
});
