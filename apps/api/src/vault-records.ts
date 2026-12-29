import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { SecretStore } from "@tangow/adapter-kit";
import type { Actor, VaultBots } from "@tangow/contracts";
import {
  isCurrentVaultExpiry,
  isVaultCardNumber,
  VaultRecordContent,
  VaultRecordCreate,
  VaultRecordDetail,
  VaultRecordKey,
  VaultRecordSummary,
  VaultRecordUpdate,
} from "@tangow/contracts";
import type { Prisma, PrismaClient } from "@tangow/db";

type VaultRecordDeps = { prisma: PrismaClient; secrets: SecretStore };
type RecordToSeal = VaultRecordContent & { label?: string; instructions?: string };
type Scope = Pick<Actor, "userId" | "spaceId">;

function scope({ userId, spaceId }: Scope) {
  return { userId, spaceId };
}

function notFound() {
  return new ORPCError("NOT_FOUND");
}

async function protectRecordValues<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not access the vault item" });
  }
}

function checkRecordInput<T>(parsed: { success: true; data: T } | { success: false }): T {
  if (!parsed.success)
    throw new ORPCError("BAD_REQUEST", { message: "Invalid vault item details" });
  return parsed.data;
}

function summary(row: { id: string; kind: string; label: string; last4: string | null }) {
  return VaultRecordSummary.parse(row);
}

async function openRecord(secrets: SecretStore, row: { id: string; ciphertext: string }) {
  const opened = await secrets.open(row.ciphertext, row.id);
  if (!opened.ok) throw new ORPCError("SERVICE_UNAVAILABLE");
  return VaultRecordContent.parse(JSON.parse(opened.plaintext));
}

async function recordSettings(
  tx: Prisma.TransactionClient,
  actor: Actor,
  bots: VaultBots,
  billingContactId: string | null,
) {
  const ids = bots === "all" ? [] : [...new Set(bots)];
  if (ids.length > 0) {
    const count = await tx.bot.count({
      where: { ...scope(actor), id: { in: ids }, archivedAt: null },
    });
    if (count !== ids.length)
      throw new ORPCError("BAD_REQUEST", { message: "Choose active bots you own in this space" });
  }
  if (billingContactId) {
    const contacts = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM vault_records
      WHERE id = ${billingContactId} AND "userId" = ${actor.userId}
        AND "spaceId" = ${actor.spaceId} AND kind = 'contact'
      FOR KEY SHARE
    `;
    if (contacts.length === 0)
      throw new ORPCError("BAD_REQUEST", { message: "Choose contact details from your vault" });
  }
  return {
    billingContactId,
    allBots: bots === "all",
    allowedBots: { create: ids.map((botId) => ({ botId })) },
  };
}

async function sealRecord(
  secrets: SecretStore,
  id: string,
  input: RecordToSeal,
  previous?: VaultRecordContent,
) {
  const displayFields =
    input.kind === "card"
      ? [input.nickname, input.holder, input.instructions]
      : [input.label, input.fullName, input.instructions];
  if (
    displayFields.some(
      (value) =>
        value &&
        ((input.kind === "card" && value.replace(/\D/g, "").includes(input.number)) ||
          [...value.matchAll(/\d(?:[\s-]*\d)+/g)].some(([sequence]) =>
            isVaultCardNumber(sequence.replace(/\D/g, "")),
          )),
    )
  ) {
    throw new ORPCError("BAD_REQUEST", { message: "Enter the card number in its own field" });
  }
  if (input.kind === "card") {
    if (
      (previous?.kind !== "card" || previous.expiry !== input.expiry) &&
      !isCurrentVaultExpiry(input.expiry, new Date())
    ) {
      throw new ORPCError("BAD_REQUEST", { message: "Enter a current card expiry date" });
    }
  }
  return {
    label:
      input.kind === "card" ? input.nickname || input.holder || "" : input.label || input.fullName,
    contactLabel: input.kind === "contact" ? input.label || null : null,
    instructions: input.instructions || null,
    last4: input.kind === "card" ? input.number.slice(-4) : null,
    ciphertext: await secrets.seal(JSON.stringify(VaultRecordContent.parse(input)), id),
  };
}

export function listVaultRecords({ prisma }: VaultRecordDeps, actor: Actor) {
  return protectRecordValues(async () => {
    const rows = await prisma.vaultRecord.findMany({
      where: scope(actor),
      select: { id: true, kind: true, label: true, last4: true },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });
    return rows.map(summary);
  });
}

export function getVaultRecord({ prisma, secrets }: VaultRecordDeps, actor: Actor, raw: unknown) {
  return protectRecordValues(async () => {
    const { id } = checkRecordInput(VaultRecordKey.safeParse(raw));
    const row = await prisma.vaultRecord.findUnique({
      where: { id, ...scope(actor) },
      include: {
        allowedBots: {
          where: { bot: { ...scope(actor), archivedAt: null } },
          select: { botId: true },
        },
      },
    });
    if (!row) throw notFound();
    const input = await openRecord(secrets, row);
    const details = {
      ...summary(row),
      instructions: row.instructions,
      bots: row.allBots ? "all" : row.allowedBots.map(({ botId }) => botId),
    };
    if (input.kind === "card") {
      const { expiry, holder, nickname } = input;
      return VaultRecordDetail.parse({
        ...details,
        expiry,
        holder,
        nickname,
        billingContactId: row.billingContactId,
      });
    }
    return VaultRecordDetail.parse({ ...input, ...details, contactLabel: row.contactLabel ?? "" });
  });
}

export function createVaultRecord(
  { prisma, secrets }: VaultRecordDeps,
  actor: Actor,
  raw: unknown,
) {
  return protectRecordValues(async () => {
    const input = checkRecordInput(VaultRecordCreate.safeParse(raw));
    const id = randomUUID();
    return prisma.$transaction(async (tx) => {
      const settings = await recordSettings(
        tx,
        actor,
        input.bots ?? [],
        input.kind === "card" ? (input.billingContactId ?? null) : null,
      );
      const data = await sealRecord(secrets, id, input);
      return summary(
        await tx.vaultRecord.create({
          data: { id, ...scope(actor), kind: input.kind, ...data, ...settings },
        }),
      );
    });
  });
}

export function updateVaultRecord(
  { prisma, secrets }: VaultRecordDeps,
  actor: Actor,
  raw: unknown,
) {
  return protectRecordValues(() =>
    prisma.$transaction(
      async (tx) => {
        const { id, ...input } = checkRecordInput(VaultRecordUpdate.safeParse(raw));
        const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM vault_records
        WHERE id = ${id} AND "userId" = ${actor.userId} AND "spaceId" = ${actor.spaceId}
        FOR NO KEY UPDATE
      `;
        if (locked.length === 0) throw notFound();
        const row = await tx.vaultRecord.findUniqueOrThrow({ where: { id } });
        if (row.kind !== input.kind) throw new ORPCError("BAD_REQUEST");

        let next: RecordToSeal;
        let previous: VaultRecordContent | undefined;
        if (input.kind === "card") {
          previous = await openRecord(secrets, row);
          if (previous.kind !== "card") throw new ORPCError("INTERNAL_SERVER_ERROR");
          const number = input.number || previous.number;
          if (number !== previous.number && !input.securityCode)
            throw new ORPCError("BAD_REQUEST", {
              message: "Enter the security code for the new card number",
            });
          next = { ...input, number, securityCode: input.securityCode || previous.securityCode };
        } else {
          next = input;
        }
        const settings = await recordSettings(
          tx,
          actor,
          input.bots ??
            (row.allBots
              ? "all"
              : (
                  await tx.vaultRecordBot.findMany({
                    where: { recordId: id, bot: { ...scope(actor), archivedAt: null } },
                    select: { botId: true },
                  })
                ).map(({ botId }) => botId)),
          input.kind === "card"
            ? input.billingContactId === undefined
              ? row.billingContactId
              : input.billingContactId
            : null,
        );
        const data = await sealRecord(secrets, id, next, previous);
        await tx.vaultRecordBot.deleteMany({ where: { recordId: id } });
        return summary(
          await tx.vaultRecord.update({ where: { id }, data: { ...data, ...settings } }),
        );
      },
      { timeout: 15_000 },
    ),
  );
}

export function removeVaultRecord({ prisma }: VaultRecordDeps, actor: Actor, raw: unknown) {
  return protectRecordValues(async () => {
    const { id } = checkRecordInput(VaultRecordKey.safeParse(raw));
    const { count } = await prisma.vaultRecord.deleteMany({ where: { id, ...scope(actor) } });
    if (count === 0) throw notFound();
    return { ok: true as const };
  });
}
