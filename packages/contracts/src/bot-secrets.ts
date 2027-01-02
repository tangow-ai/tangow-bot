import { z } from "zod";

export const BotSecretName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

const SecretHeaderName = z
  .string()
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,120}$/)
  .refine(
    (name) =>
      !/^(host|connection|content-length|content-type|transfer-encoding|te|trailer|upgrade|cookie|origin|referer|accept|proxy-.*|sec-.*|.*forwarded.*)$/i.test(
        name,
      ),
    "Unsupported credential header",
  );

const ApiSecretAuth = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bearer") }),
  z.object({ type: z.literal("header"), name: SecretHeaderName }),
  z.object({
    type: z.literal("basic"),
    username: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^:\r\n]+$/),
  }),
]);

const SecretOrigin = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        /^https:\/\/[^/?#\\\s]+\/?$/i.test(value) &&
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !value.includes("@") &&
        url.pathname === "/"
      );
    } catch {
      return false;
    }
  }, "Expected an HTTPS origin without a path, credentials, query, or fragment");

export const ApiSecretDestination = z.object({
  name: BotSecretName,
  origin: SecretOrigin,
  auth: ApiSecretAuth,
  otherOrigins: z.array(z.string()).max(0).optional(),
});
export const BotSecretAuth = z.discriminatedUnion("type", [
  ...ApiSecretAuth.options,
  z.object({
    type: z.literal("login"),
    username: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/)
      .optional(),
  }),
]);

const SecretDestinationFields = ApiSecretDestination.extend({
  auth: BotSecretAuth,
  otherOrigins: z.array(SecretOrigin).max(4).optional(),
});

function validateSites(
  { origin, otherOrigins = [], auth }: Omit<z.infer<typeof SecretDestinationFields>, "name">,
  ctx: z.RefinementCtx,
) {
  if (otherOrigins.length === 0) return;
  if (auth.type !== "login") {
    ctx.addIssue({
      code: "custom",
      path: ["otherOrigins"],
      message: "Only logins can have additional sites",
    });
    return;
  }
  const sites = [origin, ...otherOrigins];
  const canonical = sites.map((site) => URL.parse(site)?.origin);
  if (canonical.every(Boolean) && new Set(canonical).size !== sites.length) {
    ctx.addIssue({
      code: "custom",
      path: ["otherOrigins"],
      message: "Each site must have a different origin",
    });
  }
}

export const BotSecretDestination = SecretDestinationFields.superRefine(validateSites);
export type BotSecretDestination = z.infer<typeof BotSecretDestination>;

export const SignInInput = z.object({
  name: BotSecretName,
  passwordRef: z.string().min(1).max(200),
  usernameRef: z.string().min(1).max(200).optional(),
});

/** All eligible bots, or an explicit selection of the owner's bots in the space. */
export const VaultBots = z.union([z.literal("all"), z.array(z.string().min(1).max(200)).max(1000)]);
export type VaultBots = z.infer<typeof VaultBots>;

const SecretValue = z.string().min(1).max(16_384);
const SecretInstructions = z.string().max(500).nullable();

/** The value is write-only. Bots and instructions are only used when creating the item. */
export const VaultPutInput = SecretDestinationFields.extend({
  name: BotSecretName.optional(),
  value: SecretValue,
  instructions: SecretInstructions.optional(),
  bots: VaultBots.optional(),
  createOnly: z.boolean().optional(),
}).superRefine((item, ctx) => {
  validateSites(item, ctx);
  if (item.name === undefined && item.auth.type !== "login") {
    ctx.addIssue({ code: "custom", path: ["name"], message: "An API key requires a name" });
  }
});
export type VaultPutInput = z.infer<typeof VaultPutInput>;

/** Full destination and auth. Omit instructions to keep them, or send null to clear them. */
export const VaultUpdateInput = SecretDestinationFields.extend({
  value: SecretValue.optional(),
  instructions: SecretInstructions.optional(),
}).superRefine(validateSites);
export type VaultUpdateInput = z.infer<typeof VaultUpdateInput>;

/** One of the person's own items and who can use it. */
export const VaultItem = SecretDestinationFields.extend({
  otherOrigins: z.array(SecretOrigin).max(4),
  instructions: SecretInstructions,
  bots: VaultBots,
  userIds: z.array(z.string()),
  space: z.boolean(),
}).superRefine(validateSites);
export type VaultItem = z.infer<typeof VaultItem>;

/** A key another member shares with the person. Read-only for them. */
export const SharedVaultItem = ApiSecretDestination.omit({ otherOrigins: true }).extend({
  ownerName: z.string(),
  allBots: z.boolean(),
});
export type SharedVaultItem = z.infer<typeof SharedVaultItem>;

export const VaultList = z.object({ mine: z.array(VaultItem), shared: z.array(SharedVaultItem) });
export type VaultList = z.infer<typeof VaultList>;

/** The owner sets who a key is shared with; `space` also covers future members of the space. */
export const VaultShareInput = z.object({
  name: BotSecretName,
  userIds: z.array(z.string().min(1).max(200)).max(1000),
  space: z.boolean(),
});
export type VaultShareInput = z.infer<typeof VaultShareInput>;

export const VaultSetBotsInput = z.object({ name: BotSecretName, bots: VaultBots });
export type VaultSetBotsInput = z.infer<typeof VaultSetBotsInput>;

/** Written atomically with the protected value, distinct from action approval. */
export const BotSecretSubmission = z.object({ credentialSaved: ApiSecretDestination });

export const SecretHttpRequest = z
  .object({
    name: BotSecretName,
    url: z.string().max(8192),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    body: z.string().max(100_000).optional(),
    contentType: z
      .enum(["application/json", "application/x-www-form-urlencoded", "text/plain"])
      .default("application/json"),
  })
  .refine(
    (request) => request.body === undefined || !["GET", "HEAD"].includes(request.method),
    "This method cannot have a body",
  );
