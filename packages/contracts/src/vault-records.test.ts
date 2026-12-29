import { describe, expect, it } from "vitest";
import {
  isCurrentVaultExpiry,
  VaultRecordCreate,
  VaultRecordUpdate,
  vaultRecordLimits,
} from "./vault-records.js";

const card = { kind: "card", number: "4242 4242 4242 4242", expiry: "12 / 49" };
const contact = {
  kind: "contact",
  fullName: " Alex Example ",
  email: " alex@example.test ",
  phone: "+1 202 555 0100",
};

describe("vault record validation", () => {
  it("normalizes the card number and expiry and lets an edit omit the number", () => {
    expect(VaultRecordCreate.parse(card)).toEqual({
      kind: "card",
      number: "4242424242424242",
      expiry: "12/49",
    });
    expect(
      VaultRecordUpdate.safeParse({
        ...card,
        id: "5b892e8c-4950-4988-aa41-3eedca96cb13",
        number: "",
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

  it("validates the contact email and bounds the free-form fields", () => {
    expect(VaultRecordCreate.parse(contact)).toMatchObject({
      fullName: "Alex Example",
      email: "alex@example.test",
    });
    expect(VaultRecordCreate.safeParse({ ...contact, email: "alex.example.test" }).success).toBe(
      false,
    );
    expect(
      VaultRecordCreate.safeParse({
        ...contact,
        address: "x".repeat(vaultRecordLimits.address + 1),
      }).success,
    ).toBe(false);
  });
});
