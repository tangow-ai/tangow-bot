import { z } from "zod";

export const VaultRecordKind = z.enum(["card", "contact"]);
export type VaultRecordKind = z.infer<typeof VaultRecordKind>;

export const vaultRecordLimits = {
  number: 32,
  expiry: 9,
  name: 120,
  email: 254,
  phone: 50,
  address: 500,
} as const;

export function isVaultCardNumber(number: string): boolean {
  if (!/^\d{12,19}$/.test(number)) return false;
  let sum = 0;
  for (let index = number.length - 1; index >= 0; index--) {
    const digit = Number(number[index]);
    const doubled = (number.length - index) % 2 === 0 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0 && !/^0+$/.test(number);
}

const cardNumber = z
  .string()
  .max(vaultRecordLimits.number)
  .transform((value) => value.replace(/ /g, ""))
  .refine(isVaultCardNumber, "Enter a valid card number");

const expiry = z
  .string()
  .max(vaultRecordLimits.expiry)
  .transform((value) => value.replace(/ /g, ""))
  .pipe(z.string().regex(/^(0[1-9]|1[0-2])\/\d{2}$/, "Enter an expiry date in MM / YY format"));

export function isCurrentVaultExpiry(value: string, now: Date): boolean {
  const month = Number(value.slice(0, 2));
  const year = Number(value.slice(3));
  const currentYear = now.getUTCFullYear();
  const expiryYear = 2000 + year;
  return expiryYear > currentYear || (expiryYear === currentYear && month > now.getUTCMonth());
}

const optionalText = (limit: number) => z.string().trim().max(limit).optional();
const cardFields = z.object({
  kind: z.literal("card"),
  expiry,
  holder: optionalText(vaultRecordLimits.name),
  nickname: optionalText(vaultRecordLimits.name),
  billingAddress: optionalText(vaultRecordLimits.address),
});
const contactFields = z.object({
  kind: z.literal("contact"),
  fullName: z.string().trim().min(1).max(vaultRecordLimits.name),
  email: z.string().trim().max(vaultRecordLimits.email).pipe(z.email()),
  phone: z.string().trim().min(1).max(vaultRecordLimits.phone),
  address: optionalText(vaultRecordLimits.address),
});
const card = cardFields.extend({ number: cardNumber });

export const VaultRecordKey = z.object({ id: z.string().uuid() });
export const VaultRecordCreate = z.discriminatedUnion("kind", [card, contactFields]);
export type VaultRecordCreate = z.infer<typeof VaultRecordCreate>;

export const VaultRecordUpdate = z.discriminatedUnion("kind", [
  cardFields.extend({
    ...VaultRecordKey.shape,
    number: z.union([z.literal(""), cardNumber]).optional(),
  }),
  contactFields.extend(VaultRecordKey.shape),
]);
export type VaultRecordUpdate = z.infer<typeof VaultRecordUpdate>;

const summary = VaultRecordKey.extend({ label: z.string() });
export const VaultRecordSummary = z.discriminatedUnion("kind", [
  summary.extend({ kind: z.literal("card"), last4: z.string().regex(/^\d{4}$/) }),
  summary.extend({ kind: z.literal("contact") }),
]);
export type VaultRecordSummary = z.infer<typeof VaultRecordSummary>;

export const VaultRecordDetail = z.discriminatedUnion("kind", [
  cardFields.extend({ ...summary.shape, last4: z.string().regex(/^\d{4}$/) }),
  contactFields.extend(summary.shape),
]);
export type VaultRecordDetail = z.infer<typeof VaultRecordDetail>;
