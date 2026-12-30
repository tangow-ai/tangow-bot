import { ORPCError } from "@orpc/server";
import type { EncryptedSecretStore } from "@tangow/adapters";
import type { Actor, AgentSecret, AgentSecretInput, VaultBots } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { Prisma, usableBotIds, withTransactionRetry } from "@tangow/db";
import { requireSpaceOwner } from "./space-owner.js";

type AgentSecretDeps = {
  prisma: PrismaClient;
  secrets: Pick<EncryptedSecretStore, "put">;
};

const botSelection = {
  allowedBots: { select: { botId: true }, orderBy: { botId: "asc" } },
} satisfies Prisma.AgentSecretInclude;

function agentSecretDto(
  row: Prisma.AgentSecretGetPayload<{ include: typeof botSelection }>,
): AgentSecret {
  return {
    id: row.id,
    name: row.name,
    bots: row.allBots ? "all" : row.allowedBots.map(({ botId }) => botId),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAgentSecrets(deps: AgentSecretDeps, actor: Actor) {
  await requireSpaceOwner(deps.prisma, actor);
  const rows = await deps.prisma.agentSecret.findMany({
    where: { spaceId: actor.spaceId },
    orderBy: [{ name: "asc" }],
    include: botSelection,
  });
  return rows.map(agentSecretDto);
}

async function botSettings(
  tx: Prisma.TransactionClient,
  actor: Actor,
  bots: VaultBots,
  previous: ReadonlyArray<{ botId: string }> = [],
) {
  if (bots === "all") return { allBots: true, create: [], deleteMany: {} };
  const current = new Set(previous.map(({ botId }) => botId));
  const selected = new Set(bots);
  const usable = await usableBotIds(tx, actor.userId, actor.spaceId, [...current, ...selected]);
  const added = [...selected].filter((botId) => !current.has(botId));
  if (added.some((botId) => !usable.has(botId))) {
    throw new ORPCError("BAD_REQUEST", { message: "Choose active bots you can use in this space" });
  }
  return {
    allBots: false,
    create: added.map((botId) => ({ botId, selectedByUserId: actor.userId })),
    updateMany: {
      where: {
        botId: { in: [...current].filter((botId) => usable.has(botId) && selected.has(botId)) },
        selectedByUserId: { not: actor.userId },
      },
      data: { selectedByUserId: actor.userId },
    },
    deleteMany: {
      botId: { in: [...current].filter((botId) => usable.has(botId) && !selected.has(botId)) },
    },
  };
}

export async function putAgentSecret(
  deps: AgentSecretDeps,
  actor: Actor,
  input: AgentSecretInput,
  signal = new AbortController().signal,
) {
  await requireSpaceOwner(deps.prisma, actor);
  const stored = await deps.secrets.put(input.value, {
    operationId: `agent-secret:${input.name}`,
    traceId: `agent-secret:${input.name}`,
    spaceId: actor.spaceId,
    userId: actor.userId,
    signal,
  });

  const row = await withTransactionRetry(() =>
    deps.prisma.$transaction(
      async (tx) => {
        const existing = await tx.agentSecret.findUnique({
          where: { spaceId_name: { spaceId: actor.spaceId, name: input.name } },
          select: { secretId: true, ...botSelection },
        });
        if (input.createOnly && existing) throw new ORPCError("CONFLICT");
        const settings =
          input.bots === undefined
            ? undefined
            : await botSettings(tx, actor, input.bots, existing?.allowedBots);
        await tx.secret.create({
          data: {
            id: stored.id,
            userId: actor.userId,
            spaceId: actor.spaceId,
            kind: "agent-environment",
            ciphertext: stored.ciphertext,
          },
        });
        const create = {
          spaceId: actor.spaceId,
          createdByUserId: actor.userId,
          name: input.name,
          secretId: stored.id,
          ...(settings && {
            allBots: settings.allBots,
            allowedBots: { create: settings.create },
          }),
        };
        if (input.createOnly) {
          try {
            return await tx.agentSecret.create({ data: create, include: botSelection });
          } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
              throw new ORPCError("CONFLICT");
            }
            throw error;
          }
        }
        const updated = await tx.agentSecret.upsert({
          where: { spaceId_name: { spaceId: actor.spaceId, name: input.name } },
          create,
          update: {
            secretId: stored.id,
            ...(settings && {
              createdByUserId: actor.userId,
              allBots: settings.allBots,
              allowedBots: {
                create: settings.create,
                deleteMany: settings.deleteMany,
                updateMany: settings.updateMany,
              },
            }),
          },
          include: botSelection,
        });
        if (existing && existing.secretId !== stored.id) {
          await tx.secret.deleteMany({
            where: { id: existing.secretId, spaceId: actor.spaceId },
          });
        }
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
  return agentSecretDto(row);
}

export async function setAgentSecretBots(
  prisma: PrismaClient,
  actor: Actor,
  input: { id: string; bots: VaultBots },
) {
  await requireSpaceOwner(prisma, actor);
  const row = await withTransactionRetry(() =>
    prisma.$transaction(
      async (tx) => {
        const where = { id: input.id, spaceId: actor.spaceId };
        const existing = await tx.agentSecret.findUnique({ where, select: botSelection });
        if (!existing) throw new ORPCError("NOT_FOUND");
        const { allBots, create, deleteMany, updateMany } = await botSettings(
          tx,
          actor,
          input.bots,
          existing.allowedBots,
        );
        return tx.agentSecret.update({
          where,
          data: {
            createdByUserId: actor.userId,
            allBots,
            allowedBots: { create, deleteMany, updateMany },
          },
          include: botSelection,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
  return agentSecretDto(row);
}

export async function deleteAgentSecret(
  deps: AgentSecretDeps,
  actor: Actor,
  id: string,
): Promise<{ ok: true }> {
  await requireSpaceOwner(deps.prisma, actor);
  await withTransactionRetry(() =>
    deps.prisma.$transaction(
      async (tx) => {
        const existing = await tx.agentSecret.findFirst({
          where: { id, spaceId: actor.spaceId },
          select: { id: true, secretId: true },
        });
        if (!existing) throw new ORPCError("NOT_FOUND");
        await tx.agentSecret.delete({ where: { id: existing.id } });
        await tx.secret.deleteMany({
          where: { id: existing.secretId, spaceId: actor.spaceId },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );
  return { ok: true };
}
