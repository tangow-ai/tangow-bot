import { describe, expect, it } from "vitest";
import {
  isCurrentVaultExpiry,
  VaultRecordCreate,
  VaultRecordUpdate,
  vaultRecordLimits,
} from "./vault-records.js";

const card = {
  kind: "card",
  number: "4242 4242 4242 4242",
  securityCode: "007",
  expiry: "12 / 49",
};
const contact = {
  kind: "contact",
  fullName: " Alex Example ",
  emails: [" alex@example.test "],
  phones: ["+1 202 555 0100"],
};

describe("vault record validation", () => {
  it.each(["1249", "12/49", "12 / 49", "12/2049"])(
    "normalizes a formatted number and expiry %s",
    (expiry) => {
      expect(VaultRecordCreate.parse({ ...card, expiry, number: "4242-4242 4242-4242" })).toEqual({
        kind: "card",
        number: "4242424242424242",
        securityCode: "007",
        expiry: "12/49",
      });
    },
  );

  it.each([undefined, "", "12", "abcd", "12345"])(
    "rejects a missing or invalid new security code %s",
    (securityCode) => {
      expect(VaultRecordCreate.safeParse({ ...card, securityCode }).success).toBe(false);
    },
  );

  it("lets a card edit keep the current number", () => {
    expect(
      VaultRecordUpdate.safeParse({
        ...card,
        id: "5b892e8c-4950-4988-aa41-3eedca96cb13",
        number: "",
        securityCode: "",
      }).success,
    ).toBe(true);
  });

  it.each([
    "4242424242424241",
    "42424242",
    "42424242424242424242",
    "4242x424242424242",
    "0000000000000000",
  ])("rejects an invalid card number %s", (number) =>
    expect(VaultRecordCreate.safeParse({ ...card, number }).success).toBe(false),
  );

  it("rejects malformed expiries and treats a card as current through its expiry month", () => {
    expect(VaultRecordCreate.safeParse({ ...card, expiry: "13/49" }).success).toBe(false);
    const now = new Date("2049-12-31T23:59:59Z");
    expect(isCurrentVaultExpiry("12/49", now)).toBe(true);
    expect(isCurrentVaultExpiry("11/49", now)).toBe(false);
  });

  it("accepts a contact with just a name", () => {
    expect(VaultRecordCreate.parse({ kind: "contact", fullName: " Alex Example " })).toEqual({
      kind: "contact",
      fullName: "Alex Example",
    });
  });

  it("accepts ISO countries and trims email addresses", () => {
    expect(VaultRecordCreate.parse({ ...contact, country: "FR" })).toMatchObject({
      country: "FR",
      emails: ["alex@example.test"],
    });
  });

  it.each([
    { fullName: " " },
    { emails: ["alex.example.test"] },
    { phones: Array(vaultRecordLimits.contactMethods + 1).fill("+1 202 555 0100") },
    { emails: Array(vaultRecordLimits.contactMethods + 1).fill("alex@example.test") },
    { country: "ZZ" },
    { address: "x".repeat(vaultRecordLimits.address + 1) },
  ])("rejects invalid contact data %o", (fields) => {
    expect(VaultRecordCreate.safeParse({ ...contact, ...fields }).success).toBe(false);
  });
});
