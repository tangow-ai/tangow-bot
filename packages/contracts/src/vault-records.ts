import { z } from "zod";
import { VaultBots } from "./bot-secrets.js";

export const VaultRecordKind = z.enum(["card", "contact"]);
export type VaultRecordKind = z.infer<typeof VaultRecordKind>;

export const vaultRecordLimits = {
  number: 32,
  securityCode: 4,
  expiry: 9,
  name: 120,
  email: 254,
  phone: 50,
  address: 500,
  instructions: 500,
  contactMethods: 5,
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
  .transform((value) => value.replace(/[\s-]/g, ""))
  .refine(isVaultCardNumber, "Enter a valid card number");

export const VaultCardSecurityCode = z.string().regex(/^\d{3,4}$/);

export const VaultCardExpiry = z
  .string()
  .max(vaultRecordLimits.expiry)
  .transform((value) =>
    value
      .replace(/\s/g, "")
      .replace(/^(\d{2})(\d{2})$/, "$1/$2")
      .replace(/^(\d{2})\/20(\d{2})$/, "$1/$2"),
  )
  .pipe(z.string().regex(/^(0[1-9]|1[0-2])\/\d{2}$/, "Enter an expiry date in MM / YY format"));

export function isCurrentVaultExpiry(value: string, now: Date): boolean {
  const month = Number(value.slice(0, 2));
  const year = Number(value.slice(3));
  const currentYear = now.getUTCFullYear();
  const expiryYear = 2000 + year;
  return expiryYear > currentYear || (expiryYear === currentYear && month > now.getUTCMonth());
}

export const vaultCountryCodes =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );

const optionalText = (limit: number) => z.string().trim().max(limit).optional();
const metadata = z.object({
  instructions: optionalText(vaultRecordLimits.instructions),
  bots: VaultBots.optional(),
});
const paymentRef = z.string().min(1).max(200);
export const FillCardInput = z
  .strictObject({
    id: z.string().uuid(),
    fields: z.strictObject({
      numberRef: paymentRef,
      expiryRef: paymentRef.optional(),
      expiryMonthRef: paymentRef.optional(),
      expiryYearRef: paymentRef.optional(),
      securityCodeRef: paymentRef.optional(),
      nameRef: paymentRef.optional(),
    }),
  })
  .refine(
    ({ fields }) =>
      fields.expiryRef
        ? !fields.expiryMonthRef && !fields.expiryYearRef
        : Boolean(fields.expiryMonthRef && fields.expiryYearRef),
    "Pass one expiry ref or both month and year refs.",
  );

const billing = z.object({ billingContactId: z.string().uuid().nullable().optional() });
const cardFields = z.object({
  kind: z.literal("card"),
  expiry: VaultCardExpiry,
  holder: optionalText(vaultRecordLimits.name),
  nickname: optionalText(vaultRecordLimits.name),
});
const contactFields = z.object({
  kind: z.literal("contact"),
  fullName: z.string().trim().min(1).max(vaultRecordLimits.name),
  label: optionalText(vaultRecordLimits.name),
  address: optionalText(vaultRecordLimits.address),
  addressLine2: optionalText(vaultRecordLimits.address),
  city: optionalText(vaultRecordLimits.name),
  region: optionalText(vaultRecordLimits.name),
  country: z
    .string()
    .refine((value) => value === "" || vaultCountryCodes.includes(value))
    .optional(),
  postalCode: optionalText(vaultRecordLimits.phone),
  phones: z
    .array(z.string().trim().min(1).max(vaultRecordLimits.phone))
    .max(vaultRecordLimits.contactMethods)
    .optional(),
  emails: z
    .array(z.string().trim().max(vaultRecordLimits.email).pipe(z.email()))
    .max(vaultRecordLimits.contactMethods)
    .optional(),
});
const card = cardFields.extend({ number: cardNumber });

export const VaultRecordContent = z.discriminatedUnion("kind", [
  card.extend({ securityCode: VaultCardSecurityCode.optional() }),
  contactFields.omit({ label: true }),
]);
export type VaultRecordContent = z.infer<typeof VaultRecordContent>;

export const VaultRecordKey = z.object({ id: z.string().uuid() });
export const VaultRecordCreate = z.discriminatedUnion("kind", [
  card.extend({ ...metadata.shape, ...billing.shape, securityCode: VaultCardSecurityCode }),
  contactFields.extend(metadata.shape),
]);
export type VaultRecordCreate = z.infer<typeof VaultRecordCreate>;

export const VaultRecordUpdate = z.discriminatedUnion("kind", [
  cardFields.extend({
    ...VaultRecordKey.shape,
    ...metadata.shape,
    ...billing.shape,
    number: z.union([z.literal(""), cardNumber]).optional(),
    securityCode: z.union([z.literal(""), VaultCardSecurityCode]).optional(),
  }),
  contactFields.extend({ ...VaultRecordKey.shape, ...metadata.shape }),
]);
export type VaultRecordUpdate = z.infer<typeof VaultRecordUpdate>;

const summary = VaultRecordKey.extend({ label: z.string() });
const cardSummary = summary.extend({ kind: z.literal("card"), last4: z.string().regex(/^\d{4}$/) });
export const VaultRecordSummary = z.discriminatedUnion("kind", [
  cardSummary,
  summary.extend({ kind: z.literal("contact") }),
]);
export type VaultRecordSummary = z.infer<typeof VaultRecordSummary>;

const detailMetadata = z.object({ instructions: z.string().nullable(), bots: VaultBots });
export const VaultRecordDetail = z.discriminatedUnion("kind", [
  cardFields.extend({
    ...cardSummary.shape,
    ...detailMetadata.shape,
    billingContactId: z.string().uuid().nullable(),
  }),
  contactFields.extend({ ...summary.shape, ...detailMetadata.shape, contactLabel: z.string() }),
]);
export type VaultRecordDetail = z.infer<typeof VaultRecordDetail>;
