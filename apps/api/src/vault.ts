import { ORPCError } from "@orpc/server";
import type { SecretStore } from "@tangow/adapter-kit";
import {
  listBotSecrets,
  listSecretsSharedWith,
  normalizeSecretDestination,
  removeBotSecret,
  setBotSecretBots,
  shareBotSecret,
  storeBotSecret,
  updateBotSecret,
} from "@tangow/adapters";
import type {
  Actor,
  BotSecretDestination,
  VaultItem,
  VaultList,
  VaultPutInput,
  VaultSetBotsInput,
  VaultShareInput,
  VaultUpdateInput,
} from "@tangow/contracts";
import { ApiSecretDestination } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { InvalidAnswerError, Prisma } from "@tangow/db";

type VaultDeps = { prisma: PrismaClient; secrets: SecretStore };

/** The person's keys and the keys shared with them in the active space; never a value. */
export async function listVault(deps: VaultDeps, actor: Actor): Promise<VaultList> {
  const [mine, shared] = await Promise.all([
    listBotSecrets(deps.prisma, actor),
    listSecretsSharedWith(deps.prisma, actor),
  ]);
  return {
    mine: mine.map(vaultItem),
    shared: shared.map((row) => ({
      ...ApiSecretDestination.parse(normalizeSecretDestination(row)),
      ownerName: row.user.name,
      allBots: row.allBots,
    })),
  };
}

function vaultItem(row: Awaited<ReturnType<typeof listBotSecrets>>[number]): VaultItem {
  return {
    ...normalizeSecretDestination(row),
    otherOrigins: row.otherOrigins,
    instructions: row.instructions,
    bots: row.allBots ? "all" : row.allowedBots.map(({ botId }) => botId),
    userIds: row.shares.map((share) => share.userId),
    space: row.sharedWithSpace,
  };
}

export async function listVaultForBot(deps: VaultDeps, actor: Actor, botId: string) {
  return (await listBotSecrets(deps.prisma, actor, botId)).map(vaultItem);
}

export async function setVaultItemBots(deps: VaultDeps, actor: Actor, input: VaultSetBotsInput) {
  try {
    await setBotSecretBots(deps.prisma, actor, input);
  } catch (error) {
    throw vaultUpdateError(error);
  }
  return { ok: true as const };
}

function vaultUpdateError(error: unknown, createOnly = false) {
  if (
    createOnly &&
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    const meta = error.meta as
      | {
          target?: string | string[];
          driverAdapterError?: {
            cause?: { constraint?: { fields?: string[]; index?: string } };
          };
        }
      | undefined;
    const constraint = meta?.driverAdapterError?.cause?.constraint;
    const target = meta?.target ?? constraint?.fields ?? constraint?.index;
    if (
      target === "bot_secrets_userId_spaceId_name_key" ||
      (Array.isArray(target) &&
        target.length === 3 &&
        ["userId", "spaceId", "name"].every((field) => target.includes(field)))
    ) {
      return new ORPCError("CONFLICT", { message: "Name already in use" });
    }
  }
  if (error instanceof Error && error.message === "Credential not found") {
    return new ORPCError("NOT_FOUND");
  }
  if (error instanceof InvalidAnswerError) {
    return new ORPCError(error.message === "Name already in use" ? "CONFLICT" : "BAD_REQUEST", {
      message: error.message,
    });
  }
  return new ORPCError("BAD_REQUEST", { message: "Could not save" });
}

/** Only the key's owner chooses who it is shared with: the lookup is scoped to the actor's keys. */
export async function shareVaultItem(deps: VaultDeps, actor: Actor, input: VaultShareInput) {
  try {
    await shareBotSecret(deps.prisma, actor, input);
  } catch (error) {
    throw vaultUpdateError(error);
  }
  return { ok: true as const };
}

/** Adds a credential, or replaces the value of one with the same name and destination. */
export async function putVaultItem(
  deps: VaultDeps,
  actor: Actor,
  { value, bots, createOnly, instructions, ...destination }: VaultPutInput,
): Promise<BotSecretDestination> {
  try {
    return await deps.prisma.$transaction((tx) =>
      storeBotSecret({
        tx,
        secretStore: deps.secrets,
        scope: actor,
        destination,
        plaintext: value,
        bots,
        createOnly,
        instructions,
      }),
    );
  } catch (error) {
    throw vaultUpdateError(error, createOnly);
  }
}

export async function updateVaultItem(deps: VaultDeps, actor: Actor, input: VaultUpdateInput) {
  try {
    await updateBotSecret(deps.prisma, deps.secrets, actor, input);
  } catch (error) {
    throw vaultUpdateError(error);
  }
  return { ok: true as const };
}

export async function removeVaultItem(deps: VaultDeps, actor: Actor, name: string) {
  await removeBotSecret(deps.prisma, actor, name);
  return { ok: true as const };
}
