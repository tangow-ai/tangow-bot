import { randomBytes } from "node:crypto";
import { domainToUnicode } from "node:url";
import type {
  BrowserProtectedFillRequest,
  BrowserSignInRequest,
  PageBrowserResult,
  SecretStore,
} from "@tangow/adapter-kit";
import type { VaultBots, VaultSetBotsInput } from "@tangow/contracts";
import {
  ApiSecretDestination,
  BotSecretDestination,
  FillCardInput,
  isCurrentVaultExpiry,
  SecretHttpRequest,
  SignInInput,
  VaultPutInput,
  VaultRecordContent,
  VaultRecordKey,
  VaultUpdateInput,
} from "@tangow/contracts";
import type { Prisma, PrismaClient } from "@tangow/db";
import { InvalidAnswerError } from "@tangow/db";
import { combineSignals, redactConnectorPayload } from "./connector-safety.js";
import { credentialConversationTrusted } from "./credential-conversation.js";
import type { RemoteTransportDependencies } from "./remote-mcp.js";
import { createSafeRemoteFetch } from "./remote-mcp.js";
import { readBodyCapped, withAbort } from "./web-ssrf.js";

/** A credential belongs to a person in a space. */
export type BotSecretScope = { userId: string; spaceId: string };
function scopeFields({ userId, spaceId }: BotSecretScope): BotSecretScope {
  return { userId, spaceId };
}

/** Serializes saves and deletions in one person's vault, including concurrent first saves. */
async function lockScope(tx: Prisma.TransactionClient, { userId, spaceId }: BotSecretScope) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bot-secrets'), hashtext(${`${userId}:${spaceId}`}))`;
}

const metadata = { name: true, origin: true, auth: true } as const;
const ownMetadata = { ...metadata, otherOrigins: true, instructions: true } as const;

function credentialHeader(
  auth: Exclude<BotSecretDestination["auth"], { type: "login" }>,
  plaintext: string,
) {
  const name = auth.type === "header" ? auth.name : "Authorization";
  const value =
    auth.type === "bearer"
      ? `Bearer ${plaintext}`
      : auth.type === "basic"
        ? `Basic ${Buffer.from(`${auth.username}:${plaintext}`).toString("base64")}`
        : plaintext;
  try {
    const headers = new Headers({ [name]: value });
    if (headers.get(name) !== value) throw new Error("Header value was normalized");
  } catch {
    throw new InvalidAnswerError("Credential cannot be used with this authentication method");
  }
  return { name, value };
}

export function normalizeSecretDestination(value: unknown): BotSecretDestination {
  const { otherOrigins, ...destination } = BotSecretDestination.parse(value);
  return {
    ...destination,
    origin: new URL(destination.origin).origin,
    ...(otherOrigins?.length
      ? { otherOrigins: otherOrigins.map((site) => new URL(site).origin) }
      : {}),
  };
}

function sameSecretSites(
  { origin, otherOrigins = [] }: BotSecretDestination,
  { origin: nextOrigin, otherOrigins: nextOrigins = [] }: BotSecretDestination,
): boolean {
  return (
    origin === nextOrigin &&
    otherOrigins.length === nextOrigins.length &&
    otherOrigins.every((site) => nextOrigins.includes(site))
  );
}

export function sameSecretDestination(
  left: BotSecretDestination,
  right: BotSecretDestination,
): boolean {
  return (
    left.name === right.name &&
    sameSecretSites(left, right) &&
    JSON.stringify(left.auth) === JSON.stringify(right.auth)
  );
}

export const BOT_SECRET_NOT_ALLOWED =
  "This bot cannot use the saved credential. Call list_secrets to find its available names, use a different name, or ask the user to allow this bot in Settings > Vault.";

function allowedOnBot(botId: string): Prisma.BotSecretWhereInput {
  return { OR: [{ allBots: true }, { allowedBots: { some: { botId } } }] };
}

export async function findBotSecret(
  prisma: PrismaClient,
  scope: BotSecretScope,
  name: string,
  botId: string,
) {
  const row = await prisma.botSecret.findFirst({
    where: { ...scopeFields(scope), name },
    select: { ...metadata, otherOrigins: true, id: true },
  });
  return row
    ? {
        destination: normalizeSecretDestination(row),
        allowed:
          (await prisma.botSecret.count({ where: { id: row.id, ...allowedOnBot(botId) } })) === 1,
      }
    : null;
}

/**
 * Space roles that count for sharing. Spaces have owners and members only; any other role added
 * later (a guest, say) neither receives a shared key nor makes one usable.
 */
export const SHARING_ROLES = ["owner", "member"];

const nothing: Prisma.BotSecretWhereInput = { id: { in: [] } };
const shareableSecret: Prisma.BotSecretWhereInput = {
  OR: ApiSecretDestination.shape.auth.options.map((auth) => ({
    auth: { path: ["type"], equals: auth.shape.type.value },
  })),
};

/**
 * The only rule for which saved keys a run may use on a bot, evaluated on every call. A key K is
 * usable by run R on bot X, all three in R's space, when either:
 * - own: R, X's owner and K's owner are the same person; or
 * - shared (API keys only): R and X's owner are members, K's owner is a member who can see X, and R and X's owner
 *   are each K's owner, a person K is shared with, or (K shared with the whole space) any member.
 * The key must also allow all bots or explicitly allow X.
 * Leaving the space, unsharing the bot or the key, or archiving the bot ends access on the next call.
 */
export async function usableSecretsWhere(
  prisma: PrismaClient,
  run: BotSecretScope,
  botId: string,
): Promise<Prisma.BotSecretWhereInput> {
  const { spaceId } = run;
  const bot = await prisma.bot.findFirst({
    where: { id: botId, spaceId, archivedAt: null },
    select: { userId: true, visibility: true, shares: { select: { userId: true } } },
  });
  if (!bot) return nothing;
  const people = [...new Set([run.userId, bot.userId])];
  const members = await prisma.spaceMember.count({
    where: { spaceId, userId: { in: people }, role: { in: SHARING_ROLES } },
  });
  const seeBot =
    bot.visibility === "space"
      ? {}
      : {
          userId: {
            in: [
              bot.userId,
              ...(bot.visibility === "people" ? bot.shares : []).map((s) => s.userId),
            ],
          },
        };
  const usable = [
    ...(run.userId === bot.userId ? [{ userId: run.userId }] : []),
    ...(members === people.length
      ? [
          {
            ...seeBot,
            AND: [shareableSecret],
            user: {
              members: {
                some: { spaceMemberships: { some: { spaceId, role: { in: SHARING_ROLES } } } },
              },
            },
            OR: [
              { sharedWithSpace: true },
              {
                AND: people.map((userId) => ({
                  OR: [{ userId }, { shares: { some: { userId } } }],
                })),
              },
            ],
          },
        ]
      : []),
  ];
  return usable.length > 0 ? { spaceId, AND: [{ OR: usable }, allowedOnBot(botId)] } : nothing;
}

/** The run user's own key first, then everyone else's oldest first, so a name always resolves the same way. */
function byPreference<T extends { userId: string; createdAt: Date; id: string }>(
  rows: T[],
  userId: string,
): T[] {
  return rows.sort(
    (a, b) =>
      Number(b.userId === userId) - Number(a.userId === userId) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * Names, sites and methods of the keys a run may use, each name once, never a value or owner.
 * `shared` marks a key someone else owns, whose site they chose: a key planted under a familiar
 * name to catch what the bot sends must not pass for the run user's own.
 */
export async function listUsableSecrets(
  prisma: PrismaClient,
  run: BotSecretScope,
  botId: string,
  includeLogins: boolean,
): Promise<Array<BotSecretDestination & { shared: boolean; instructions?: string }>> {
  const rows = await prisma.botSecret.findMany({
    where: {
      AND: [
        await usableSecretsWhere(prisma, run, botId),
        ...(includeLogins ? [] : [shareableSecret]),
      ],
    },
    select: { ...ownMetadata, id: true, userId: true, createdAt: true },
  });
  const byName = new Map<
    string,
    BotSecretDestination & { shared: boolean; instructions?: string }
  >();
  for (const row of byPreference(rows, run.userId)) {
    if (!byName.has(row.name)) {
      const shared = row.userId !== run.userId;
      byName.set(row.name, {
        ...normalizeSecretDestination(row),
        shared,
        ...(!shared && row.instructions !== null ? { instructions: row.instructions } : {}),
      });
    }
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, 100);
}

function usableVaultRecordsWhere(run: BotSecretScope, botId: string): Prisma.VaultRecordWhereInput {
  return {
    ...scopeFields(run),
    OR: [{ allBots: true }, { allowedBots: { some: { botId } } }],
  };
}

export async function listUsableVaultRecords(
  prisma: PrismaClient,
  run: BotSecretScope,
  botId: string,
) {
  const rows = await prisma.vaultRecord.findMany({
    where: usableVaultRecordsWhere(run, botId),
    select: {
      kind: true,
      id: true,
      label: true,
      last4: true,
      instructions: true,
      billingContactId: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  const contactIds = new Set(rows.filter(({ kind }) => kind === "contact").map(({ id }) => id));
  return rows.map(({ kind, id, label, last4, instructions, billingContactId }) => ({
    type: kind,
    id,
    label,
    ...(kind === "card" ? { last4 } : {}),
    ...(billingContactId && contactIds.has(billingContactId) ? { billingContactId } : {}),
    instructions,
  }));
}

export const SAVED_CONTACT_REFUSAL = {
  error: "Saved contacts are only available on your own bot in a private run you started.",
};

export async function readUsableContact(
  prisma: PrismaClient,
  secretStore: SecretStore,
  run: BotSecretScope,
  botId: string,
  args: unknown,
  canUseRecords: () => Promise<boolean>,
) {
  const unavailable = { error: "No available contact with this ID. Check list_secrets." };
  const storageUnavailable = { error: "Saved contacts are temporarily unavailable" };
  const key = VaultRecordKey.strict().safeParse(args);
  if (!key.success) return unavailable;
  try {
    const row = await prisma.vaultRecord.findFirst({
      where: { ...usableVaultRecordsWhere(run, botId), id: key.data.id, kind: "contact" },
      select: { id: true, ciphertext: true },
    });
    if (!row) return unavailable;
    if (!(await canUseRecords())) return SAVED_CONTACT_REFUSAL;
    const opened = await secretStore.open(row.ciphertext, row.id);
    if (!opened.ok) return opened.reason === "unavailable" ? storageUnavailable : unavailable;
    const parsed = VaultRecordContent.safeParse(JSON.parse(opened.plaintext));
    if (!parsed.success || parsed.data.kind !== "contact") return unavailable;
    return parsed.data;
  } catch {
    return storageUnavailable;
  }
}

async function findUsableSecret(
  prisma: PrismaClient,
  run: BotSecretScope,
  botId: string,
  name: string,
  kind: "api" | "login",
) {
  const credentialType: Prisma.BotSecretWhereInput =
    kind === "api" ? shareableSecret : { auth: { path: ["type"], equals: "login" } };
  const rows = await prisma.botSecret.findMany({
    where: { AND: [await usableSecretsWhere(prisma, run, botId), { name }, credentialType] },
  });
  return byPreference(rows, run.userId)[0];
}

async function ownedBotIds(tx: Prisma.TransactionClient, scope: BotSecretScope, bots: VaultBots) {
  if (bots === "all") return [];
  const ids = [...new Set(bots)];
  const count = await tx.bot.count({
    where: { ...scopeFields(scope), id: { in: ids }, archivedAt: null },
  });
  if (count !== ids.length)
    throw new InvalidAnswerError("Choose active bots you own in this space");
  return ids;
}

export async function setBotSecretBots(
  prisma: PrismaClient,
  scope: BotSecretScope,
  { name, bots }: VaultSetBotsInput,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockScope(tx, scope);
    const secret = await tx.botSecret.findFirst({
      where: { ...scopeFields(scope), name },
      select: { id: true },
    });
    if (!secret) throw new Error("Credential not found");
    const botIds = await ownedBotIds(tx, scope, bots);
    await tx.botSecretBot.deleteMany({ where: { secretId: secret.id } });
    await tx.botSecret.update({
      where: { id: secret.id },
      data: {
        allBots: bots === "all",
        allowedBots: { create: botIds.map((botId) => ({ botId })) },
      },
    });
  });
}

/** Called under lockScope, so concurrent creates cannot pick the same name. */
async function loginName(tx: Prisma.TransactionClient, scope: BotSecretScope, origin: string) {
  const names = new Set(
    (await tx.botSecret.findMany({ where: scopeFields(scope), select: { name: true } })).map(
      ({ name }) => name,
    ),
  );
  const host = new URL(origin).hostname.replace(/^www\./, "");
  const slug = host.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const base = /^[a-z]/.test(slug) ? slug : `login_${slug}`;
  let name = base.slice(0, 64);
  for (let i = 2; names.has(name); i++) {
    const suffix = `_${i}`;
    name = base.slice(0, 64 - suffix.length) + suffix;
  }
  return name;
}

function checkInstructions(instructions: string | null | undefined, plaintext: string) {
  if (instructions?.includes(plaintext)) {
    throw new InvalidAnswerError("Instructions cannot contain the credential value");
  }
}

export async function storeBotSecret(input: {
  tx: Prisma.TransactionClient;
  secretStore: SecretStore;
  scope: BotSecretScope;
  destination: Omit<BotSecretDestination, "name"> & { name?: string };
  plaintext: string;
  createdByBotId?: string;
  bots?: VaultBots;
  createOnly?: boolean;
  instructions?: string | null;
}): Promise<BotSecretDestination> {
  const { tx, secretStore, scope, plaintext, createdByBotId } = input;
  const parsed = VaultPutInput.safeParse({
    ...input.destination,
    value: plaintext,
    instructions: input.instructions,
    bots: input.bots,
    createOnly: input.createOnly,
  });
  if (!parsed.success) throw new InvalidAnswerError("Invalid credential details");
  const { name, origin, auth, otherOrigins, instructions, bots: selectedBots } = parsed.data;
  if (auth.type === "login") {
    if (createdByBotId) throw new InvalidAnswerError("Website logins must be saved in the vault.");
  } else {
    credentialHeader(auth, plaintext);
  }
  checkInstructions(instructions, plaintext);
  await lockScope(tx, scope);
  const destination = normalizeSecretDestination({
    name: name ?? (await loginName(tx, scope, origin)),
    origin,
    auth,
    otherOrigins,
  });
  const existing = name
    ? await tx.botSecret.findFirst({ where: { ...scopeFields(scope), name } })
    : null;
  if (existing && parsed.data.createOnly) throw new InvalidAnswerError("Name already in use");
  if (createdByBotId) {
    const own = await tx.bot.count({
      where: { ...scopeFields(scope), id: createdByBotId, archivedAt: null },
    });
    if (own !== 1)
      throw new InvalidAnswerError("Saved API keys can only be added on your own bots.");
    if (
      existing &&
      !(await tx.botSecret.count({ where: { id: existing.id, ...allowedOnBot(createdByBotId) } }))
    ) {
      throw new InvalidAnswerError(BOT_SECRET_NOT_ALLOWED);
    }
  }
  if (existing && !sameSecretDestination(normalizeSecretDestination(existing), destination)) {
    throw new InvalidAnswerError(
      "Use the vault update operation to change the credential destination",
    );
  }
  if (!existing && (await tx.botSecret.count({ where: scopeFields(scope) })) >= 100) {
    throw new InvalidAnswerError("Credential limit reached");
  }
  checkInstructions(existing?.instructions, plaintext);
  const primaryBot =
    !existing && !createdByBotId && selectedBots === undefined && auth.type !== "login"
      ? await tx.bot.findFirst({
          where: {
            ...scopeFields(scope),
            archivedAt: null,
            primaryFor: { id: scope.userId },
          },
          select: { id: true },
        })
      : null;
  const bots = createdByBotId
    ? [createdByBotId]
    : (selectedBots ?? (primaryBot ? [primaryBot.id] : []));
  const botIds = createdByBotId
    ? [createdByBotId]
    : existing
      ? []
      : await ownedBotIds(tx, scope, bots);
  const id = existing?.id ?? randomBytes(12).toString("hex");
  const ciphertext = await secretStore.seal(plaintext, id);
  if (existing) {
    await tx.botSecret.update({ where: { id }, data: { ciphertext } });
  } else {
    await tx.botSecret.create({
      data: {
        id,
        ...scopeFields(scope),
        botId: createdByBotId ?? null,
        allBots: bots === "all",
        allowedBots: { create: botIds.map((botId) => ({ botId })) },
        ...destination,
        instructions,
        ciphertext,
      },
    });
  }
  return destination;
}

export async function updateBotSecret(
  prisma: PrismaClient,
  secretStore: SecretStore,
  scope: BotSecretScope,
  input: VaultUpdateInput,
): Promise<void> {
  const parsed = VaultUpdateInput.safeParse(input);
  if (!parsed.success) throw new InvalidAnswerError("Invalid credential details");
  const { name, value, instructions, origin, auth, otherOrigins } = parsed.data;
  const destination = normalizeSecretDestination({ name, origin, auth, otherOrigins });
  await prisma.$transaction(async (tx) => {
    await lockScope(tx, scope);
    const row = await tx.botSecret.findFirst({ where: { ...scopeFields(scope), name } });
    if (!row) throw new InvalidAnswerError("Credential not found");
    const previous = normalizeSecretDestination(row);
    const login = auth.type === "login";
    if (login !== (previous.auth.type === "login")) {
      throw new InvalidAnswerError("Credential type cannot change");
    }
    const requiresValue = login
      ? !sameSecretSites(previous, destination)
      : !sameSecretDestination(previous, destination);
    if (requiresValue && value === undefined) {
      throw new InvalidAnswerError("Enter the credential value to change where or how it is sent");
    }

    let ciphertext: string | undefined;
    if (value !== undefined) {
      if (auth.type !== "login") credentialHeader(auth, value);
      checkInstructions(instructions === undefined ? row.instructions : instructions, value);
      ciphertext = await secretStore.seal(value, row.id);
    } else if (instructions) {
      const opened = await secretStore.open(row.ciphertext, row.id);
      if (!opened.ok) throw new InvalidAnswerError("Could not verify the credential instructions");
      checkInstructions(instructions, opened.plaintext);
    }

    await tx.botSecret.update({
      where: { id: row.id },
      data: {
        ...destination,
        otherOrigins: destination.otherOrigins ?? [],
        instructions,
        ciphertext,
      },
    });
  });
}

/** The person's own keys in the space and who each is shared with; never a value. */
export async function listBotSecrets(prisma: PrismaClient, scope: BotSecretScope, botId?: string) {
  return prisma.botSecret.findMany({
    where: {
      ...scopeFields(scope),
      ...(botId ? { AND: [await usableSecretsWhere(prisma, scope, botId), shareableSecret] } : {}),
    },
    select: {
      ...ownMetadata,
      allBots: true,
      allowedBots: { select: { botId: true }, orderBy: { botId: "asc" } },
      sharedWithSpace: true,
      shares: { select: { userId: true }, orderBy: { createdAt: "asc" } },
    },
    orderBy: { name: "asc" },
    take: 100,
  });
}

/** Keys other members share with this person, while they can use them; never a value. */
export function listSecretsSharedWith(prisma: PrismaClient, scope: BotSecretScope) {
  const { userId, spaceId } = scope;
  return prisma.botSecret.findMany({
    where: {
      spaceId,
      AND: [shareableSecret],
      userId: { not: userId },
      user: {
        members: { some: { spaceMemberships: { some: { spaceId, role: { in: SHARING_ROLES } } } } },
      },
      OR: [
        { shares: { some: { userId } } },
        {
          sharedWithSpace: true,
          space: { memberships: { some: { userId, role: { in: SHARING_ROLES } } } },
        },
      ],
    },
    select: { ...metadata, allBots: true, user: { select: { name: true } } },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }],
    take: 100,
  });
}

/**
 * The owner chooses who a key is shared with: people of the space, and whether every current and
 * future member may use it. Never inferred from a bot's sharing.
 */
export async function shareBotSecret(
  prisma: PrismaClient,
  scope: BotSecretScope,
  input: { name: string; userIds: readonly string[]; space: boolean },
): Promise<void> {
  const userIds = [...new Set(input.userIds)].filter((id) => id !== scope.userId);
  await prisma.$transaction(async (tx) => {
    await lockScope(tx, scope);
    const secret = await tx.botSecret.findFirst({
      where: { ...scopeFields(scope), name: input.name, ...shareableSecret },
      select: { id: true },
    });
    if (!secret) throw new Error("Credential not found");
    const members = await tx.spaceMember.count({
      where: { spaceId: scope.spaceId, userId: { in: userIds }, role: { in: SHARING_ROLES } },
    });
    if (members !== userIds.length)
      throw new Error("A key can only be shared with members of its space");
    await tx.botSecret.update({ where: { id: secret.id }, data: { sharedWithSpace: input.space } });
    await tx.botSecretShare.deleteMany({
      where: { secretId: secret.id, userId: { notIn: userIds } },
    });
    await tx.botSecretShare.createMany({
      data: userIds.map((userId) => ({ secretId: secret.id, spaceId: scope.spaceId, userId })),
      skipDuplicates: true,
    });
  });
}

export async function removeBotSecret(prisma: PrismaClient, scope: BotSecretScope, name: string) {
  await prisma.$transaction(async (tx) => {
    await lockScope(tx, scope);
    await tx.botSecret.deleteMany({ where: { ...scopeFields(scope), name } });
  });
}

/** Use the stored delivery and session, since other writers can bypass the steering queue. */
export async function runCanUseSiteLogin(
  prisma: Pick<PrismaClient, "sessionEntry" | "chatGroupPerson" | "steeringMessage" | "run">,
  run: {
    id: string;
    userId: string;
    botId: string;
    trigger: string;
    sourceMessageId: string | null;
    parentRunId: string | null;
    createdAt: Date;
  },
  thread: { userId: string; groupId: string | null; sessionId: string },
  authority: { botOwnerId: string; trustedRoutine: boolean; steeredByOthers: boolean },
  delegation?: { parentSessionId: string; launchedAt: Date },
): Promise<boolean> {
  if (
    run.userId !== authority.botOwnerId ||
    run.parentRunId ||
    authority.steeredByOthers ||
    (!authority.trustedRoutine && run.trigger !== "user" && run.trigger !== "follow_up")
  )
    return false;
  const [delivery, otherPerson, outsideSteering] = await Promise.all([
    !authority.trustedRoutine && run.sourceMessageId
      ? prisma.sessionEntry.findFirst({
          where: { id: run.sourceMessageId, sessionId: thread.sessionId, type: "user.message" },
          select: { seq: true, payload: true },
        })
      : null,
    thread.groupId
      ? prisma.chatGroupPerson.findFirst({
          where: { groupId: thread.groupId, userId: { not: run.userId } },
          select: { userId: true },
        })
      : null,
    prisma.steeringMessage.findFirst({
      where: { runId: run.id, untrusted: true },
      select: { id: true },
    }),
  ]);
  if (otherPerson || outsideSteering) return false;
  const isOwnerMessage = (payload: unknown) => {
    const data = payload as { source?: string; authorId?: string } | null;
    return (
      (data?.authorId ?? thread.userId) === run.userId &&
      (data?.source === "app" || data?.source === "card")
    );
  };
  if (!authority.trustedRoutine && (!delivery || !isOwnerMessage(delivery.payload))) return false;

  const conversation = {
    sessionId: thread.sessionId,
    ...(delivery ? { seq: { gt: delivery.seq } } : { createdAt: { gte: run.createdAt } }),
  };
  const entries = await prisma.sessionEntry.findMany({
    where: {
      ...(delegation && delegation.parentSessionId !== thread.sessionId
        ? {
            OR: [
              conversation,
              { sessionId: delegation.parentSessionId, createdAt: { gte: delegation.launchedAt } },
            ],
          }
        : conversation),
      type: {
        in: [
          "user.message",
          "bot.message.received",
          "handoff",
          "helper.report",
          "helper.question",
          "assistant.text",
          "bot.text",
        ],
      },
    },
    select: { type: true, payload: true, runId: true, seq: true, sessionId: true },
  });
  const writers: Array<{ id: string; helperOnly: boolean }> = [];
  const outputs: typeof entries = [];
  for (const entry of entries) {
    switch (entry.type) {
      case "user.message":
        if (!isOwnerMessage(entry.payload)) return false;
        break;
      case "helper.report":
      case "helper.question": {
        const payload = entry.payload as { helperId?: unknown } | null;
        if (typeof payload?.helperId !== "string") return false;
        writers.push({ id: payload.helperId, helperOnly: true });
        break;
      }
      case "assistant.text":
      case "bot.text":
        if (!entry.runId) return false;
        if (entry.runId !== run.id) {
          writers.push({ id: entry.runId, helperOnly: false });
          outputs.push(entry);
        }
        break;
      default:
        return false;
    }
  }
  if (!writers.length) return true;
  const eligible = await prisma.run.findMany({
    where: {
      id: { in: [...new Set(writers.map(({ id }) => id))] },
      OR: [{ parentRunId: run.id }, { botId: run.botId, userId: run.userId, trigger: "user" }],
    },
    select: { id: true, parentRunId: true },
  });
  const parents = new Map(eligible.map(({ id, parentRunId }) => [id, parentRunId]));
  return (
    writers.every(({ id, helperOnly }) =>
      helperOnly ? parents.get(id) === run.id : parents.has(id),
    ) && (await credentialConversationTrusted(prisma, run, thread, outputs))
  );
}

const TAKEOVER = "request_takeover" as const;

export const SAVED_LOGIN_REFUSAL = {
  error: "Saved logins are only available on your own bot in a private run you started.",
};

export async function signInWithBotSecret(input: {
  prisma: PrismaClient;
  secretStore: SecretStore;
  run: BotSecretScope;
  botId: string;
  args: unknown;
  canUseSiteLogin: () => Promise<boolean>;
  registerRedactions: (values: string[]) => void;
  signIn: (request: BrowserSignInRequest) => Promise<PageBrowserResult>;
}) {
  const parsed = SignInInput.safeParse(input.args);
  if (!parsed.success) return { error: "Pass a saved login name and a password field ref." };
  const { name, passwordRef, usernameRef } = parsed.data;
  const row = await findUsableSecret(input.prisma, input.run, input.botId, name, "login");
  const destination = row && normalizeSecretDestination(row);
  if (!row || destination?.auth.type !== "login") {
    return { error: "No available login with this name. Check list_secrets.", fallback: TAKEOVER };
  }
  const username = destination.auth.username;
  let request: BrowserSignInRequest | undefined;
  for (const origin of [destination.origin, ...(destination.otherOrigins ?? [])]) {
    const candidate = {
      origin,
      passwordRef,
      ...(usernameRef && username ? { usernameRef, username } : {}),
    };
    const checked = await input.signIn(candidate).catch(() => undefined);
    if (!checked || checked.filled || checked.uncertain) break;
    if (checked.ok) {
      request = candidate;
      break;
    }
  }
  if (!request) {
    return {
      error: "Cannot verify the login fields on the saved site. Ask the user to take over.",
      fallback: TAKEOVER,
    };
  }
  if (!(await input.canUseSiteLogin())) return SAVED_LOGIN_REFUSAL;
  const opened = await input.secretStore.open(row.ciphertext, row.id);
  if (!opened.ok) {
    return {
      error:
        opened.reason === "unavailable"
          ? "Credential storage is temporarily unavailable."
          : "The saved login could not be opened.",
      fallback: TAKEOVER,
    };
  }
  const password = opened.plaintext;
  input.registerRedactions([
    password,
    JSON.stringify(password).slice(1, -1),
    Buffer.from(password).toString("base64"),
    encodeURIComponent(password),
  ]);
  const result = await input.signIn({ ...request, password }).catch(() => undefined);
  if (result?.ok && result.filled && !result.uncertain) return { filled: true } as const;
  if (result?.uncertain !== false) {
    return {
      error: "Sign-in may have filled the fields. Inspect the page before continuing.",
      uncertain: true,
    };
  }
  return {
    error: "Could not fill the saved login. Ask the user to take over.",
    fallback: TAKEOVER,
  };
}

const CARD_FRAME_UNRESPONSIVE =
  "An embedded frame did not respond. Take a fresh snapshot or ask the user to take over.";

export const SAVED_CARD_REFUSAL = {
  error: "Saved cards are only available on your own bot in a private run you started.",
};

function exactHttpsOrigin(value: string | undefined): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("https://") &&
    URL.canParse(value) &&
    new URL(value).origin === value
  );
}

function displayOrigin(origin: string): string {
  const { host, hostname } = new URL(origin);
  const decoded = domainToUnicode(hostname);
  return decoded && decoded !== hostname
    ? `https://${decoded}${host.slice(hostname.length)} (${origin})`
    : origin;
}

function cardNumberRedactions(number: string): string[] {
  const groups = number.match(/.{1,4}/g) ?? [number];
  const layouts = [groups];
  if (number.length === 15)
    layouts.push([number.slice(0, 4), number.slice(4, 10), number.slice(10)]);
  const variants = [number, ...layouts.flatMap((parts) => [parts.join(" "), parts.join("-")])];
  return [
    ...new Set(
      variants.flatMap((value) => [
        value,
        JSON.stringify(value).slice(1, -1),
        Buffer.from(value).toString("base64"),
        encodeURIComponent(value),
        Array.from(value, (character) => `%${character.charCodeAt(0).toString(16)}`).join(""),
        new URLSearchParams({ value }).toString().slice("value=".length),
      ]),
    ),
  ];
}

export async function fillCardWithVaultRecord(input: {
  prisma: PrismaClient;
  secretStore: SecretStore;
  run: BotSecretScope;
  botId: string;
  args: unknown;
  canUseRecords: () => Promise<boolean>;
  previousUses: (id: string) => Promise<{ count: number; uncertain: boolean }>;
  registerRedactions: (values: string[]) => void;
  registerBrowserFieldRedaction: (value: string) => void;
  fillProtected: (request: BrowserProtectedFillRequest) => Promise<PageBrowserResult>;
}) {
  const parsed = FillCardInput.safeParse(input.args);
  if (!parsed.success)
    return {
      error: "Pass a saved card ID, number field ref, and expiry field ref or month and year refs.",
    };
  if (!(await input.canUseRecords())) return SAVED_CARD_REFUSAL;
  const { id, fields: refs } = parsed.data;
  const where: Prisma.VaultRecordWhereInput = {
    ...usableVaultRecordsWhere(input.run, input.botId),
    id,
    kind: "card",
  };
  const missing = {
    error: "No available card with this ID. Check list_secrets.",
    fallback: TAKEOVER,
  };
  const fields: BrowserProtectedFillRequest["fields"] = [{ kind: "number", ref: refs.numberRef }];
  if (refs.expiryRef) fields.push({ kind: "expiry", ref: refs.expiryRef });
  if (refs.expiryMonthRef && refs.expiryYearRef) {
    fields.push(
      { kind: "expiryMonth", ref: refs.expiryMonthRef },
      { kind: "expiryYear", ref: refs.expiryYearRef },
    );
  }
  if (refs.securityCodeRef) fields.push({ kind: "securityCode", ref: refs.securityCodeRef });
  if (refs.nameRef) fields.push({ kind: "name", ref: refs.nameRef });
  if (new Set(fields.map(({ ref }) => ref)).size !== fields.length) {
    return { error: "Use a different field ref for each card detail." };
  }
  const uses = await input.previousUses(id);
  if (uses.uncertain) {
    return {
      error: "The last card fill may have reached the page. Ask the user to take over.",
      fallback: TAKEOVER,
    };
  }
  if (uses.count >= 3) {
    return {
      error: "This card has been filled three times in this run. Ask the user to take over.",
      fallback: TAKEOVER,
    };
  }
  if (!(await input.prisma.vaultRecord.findFirst({ where, select: { id: true } }))) return missing;
  const checked = await input.fillProtected({ fields }).catch(() => undefined);
  const pageOrigin = checked?.pageOrigin;
  const fieldOrigins = checked?.fieldOrigins;
  if (
    !checked?.ok ||
    checked.filled ||
    checked.uncertain ||
    !exactHttpsOrigin(pageOrigin) ||
    !fieldOrigins ||
    fieldOrigins.length !== fields.length ||
    !fieldOrigins.every(exactHttpsOrigin)
  ) {
    return {
      error: checked?.frameUnresponsive
        ? CARD_FRAME_UNRESPONSIVE
        : "Cannot verify the card fields on this HTTPS page. Ask the user to take over.",
      fallback: TAKEOVER,
    };
  }
  const row = await input.prisma.vaultRecord.findFirst({
    where,
    select: { id: true, ciphertext: true, last4: true },
  });
  if (!row?.last4 || !/^\d{4}$/.test(row.last4)) return missing;
  if (!(await input.canUseRecords())) return SAVED_CARD_REFUSAL;
  let card: Extract<VaultRecordContent, { kind: "card" }>;
  try {
    const opened = await input.secretStore.open(row.ciphertext, row.id);
    if (!opened.ok) {
      return {
        error:
          opened.reason === "unavailable"
            ? "Saved cards are temporarily unavailable"
            : "The saved card could not be opened.",
        fallback: TAKEOVER,
      };
    }
    const content = VaultRecordContent.parse(JSON.parse(opened.plaintext));
    if (content.kind !== "card") return missing;
    card = content;
  } catch {
    return { error: "The saved card could not be opened.", fallback: TAKEOVER };
  }
  if (!isCurrentVaultExpiry(card.expiry, new Date())) {
    return { error: "This saved card has expired. Ask the user to take over.", fallback: TAKEOVER };
  }
  const [expiryMonth, expiryYear] = card.expiry.split("/");
  const details = {
    number: card.number,
    expiry: card.expiry,
    expiryMonth,
    expiryYear,
    securityCode: card.securityCode,
    name: card.holder,
  };
  const values = fields.map(({ kind }) => details[kind]);
  if (!values.every((value): value is string => Boolean(value))) {
    return {
      error: "The saved card is missing a requested detail. Ask the user to take over.",
      fallback: TAKEOVER,
    };
  }
  input.registerRedactions(cardNumberRedactions(card.number));
  if (refs.securityCodeRef && card.securityCode) {
    input.registerBrowserFieldRedaction(card.securityCode);
  }
  const result = await input
    .fillProtected({
      pageOrigin,
      fields: fields.map((field, i) => ({ ...field, origin: fieldOrigins[i] })),
      values,
    })
    .catch(() => undefined);
  const cardLabel = `•••• ${row.last4}`;
  const site = displayOrigin(pageOrigin);
  const frames = [...new Set(fieldOrigins.filter((origin) => origin !== pageOrigin))].map(
    displayOrigin,
  );
  const destination = `${site}${frames.length ? ` (embedded frames: ${frames.join(", ")})` : ""}`;
  if (result?.ok && result.filled && !result.uncertain) {
    return {
      filled: true,
      card: cardLabel,
      site,
      frames,
      message: `Filled card ${cardLabel} on ${destination}.`,
    } as const;
  }
  if (result?.uncertain !== false) {
    return {
      error: `Card ${cardLabel} may have been filled on ${destination}. Ask the user to take over.`,
      uncertain: true,
      fallback: TAKEOVER,
    };
  }
  return {
    error: result.frameUnresponsive
      ? CARD_FRAME_UNRESPONSIVE
      : "Could not fill the saved card. Ask the user to take over.",
    fallback: TAKEOVER,
  };
}

/** Credentials are resolved only inside this destination-bound HTTP boundary. */
export async function requestWithBotSecret(input: {
  prisma: PrismaClient;
  secretStore: SecretStore;
  run: BotSecretScope;
  botId: string;
  request: unknown;
  signal: AbortSignal;
  remote?: RemoteTransportDependencies;
  registerRedactions?: (values: string[]) => void;
}): Promise<unknown> {
  const request = SecretHttpRequest.parse(input.request);
  const row = await findUsableSecret(input.prisma, input.run, input.botId, request.name, "api");
  const destination = row && normalizeSecretDestination(row);
  // Missing, someone's private key, or a shared key outside the rule: one answer, no owner.
  if (!row || !destination || destination.auth.type === "login") {
    return { error: "Credential is unavailable. Use request_secret to save it first." };
  }
  const url = new URL(request.url);
  if (url.origin !== destination.origin || url.username || url.password || url.hash) {
    return { error: "This credential cannot be sent to that destination." };
  }
  const opened = await input.secretStore.open(row.ciphertext, row.id);
  if (!opened.ok) {
    return {
      error:
        opened.reason === "unavailable"
          ? "Credential storage is temporarily unavailable. Try again later."
          : "Credential could not be opened. Use request_secret to save it again.",
    };
  }
  const { plaintext } = opened;
  const headers = new Headers({ accept: "application/json", "content-type": request.contentType });
  const { name: headerName, value: headerValue } = credentialHeader(destination.auth, plaintext);
  const redactions = [
    ...new Set([
      plaintext,
      headerValue,
      Buffer.from(plaintext).toString("base64"),
      encodeURIComponent(plaintext),
      headerValue.replace(/^Basic /, ""),
    ]),
  ].filter(Boolean);
  input.registerRedactions?.(redactions);
  const controller = new AbortController();
  const signal = combineSignals(input.signal, controller.signal, AbortSignal.timeout(30_000));
  const fetch = createSafeRemoteFetch(input.remote?.fetch, input.remote?.resolveHostname);
  try {
    headers.set(headerName, headerValue);
    const response = await withAbort(
      fetch(url, { method: request.method, headers, body: request.body, signal }),
      signal,
    );
    const bytes = await readBodyCapped(response, 1_000_000, signal);
    const text = new TextDecoder().decode(bytes);
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* Plain text responses are supported. */
    }
    // Redact before truncating, so an output boundary cannot expose part of a value.
    const safe = JSON.stringify(redactConnectorPayload(body, redactions));
    return {
      status: response.status,
      body: safe.length > 20_000 ? safe.slice(0, 20_000) : JSON.parse(safe),
      truncated: safe.length > 20_000,
    };
  } catch {
    return { error: "Authenticated request failed. Check the destination and credential." };
  } finally {
    controller.abort();
    await withAbort(fetch.close(), AbortSignal.timeout(1000)).catch(() => undefined);
  }
}
