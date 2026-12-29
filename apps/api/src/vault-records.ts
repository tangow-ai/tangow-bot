import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { SecretStore } from "@tangow/adapter-kit";
import type { Actor } from "@tangow/contracts";
import {
  isCurrentVaultExpiry,
  VaultRecordCreate,
  VaultRecordDetail,
  VaultRecordKey,
  VaultRecordSummary,
  VaultRecordUpdate,
} from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";

type VaultRecordDeps = { prisma: PrismaClient; secrets: SecretStore };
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
  return VaultRecordCreate.parse(JSON.parse(opened.plaintext));
}

async function sealRecord(
  secrets: SecretStore,
  id: string,
  input: VaultRecordCreate,
  previous?: VaultRecordCreate,
) {
  if (input.kind === "card") {
    if (
      (previous?.kind !== "card" || previous.expiry !== input.expiry) &&
      !isCurrentVaultExpiry(input.expiry, new Date())
    ) {
      throw new ORPCError("BAD_REQUEST", { message: "Enter a current card expiry date" });
    }
    const { number, nickname, holder, billingAddress } = input;
    if (
      [nickname, holder, billingAddress].some((value) => value?.replace(/\D/g, "").includes(number))
    ) {
      throw new ORPCError("BAD_REQUEST", { message: "Enter the card number in its own field" });
    }
  }
  return {
    label: input.kind === "card" ? input.nickname || input.holder || "" : input.fullName,
    last4: input.kind === "card" ? input.number.slice(-4) : null,
    ciphertext: await secrets.seal(JSON.stringify(input), id),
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
    const row = await prisma.vaultRecord.findUnique({ where: { id, ...scope(actor) } });
    if (!row) throw notFound();
    const input = await openRecord(secrets, row);
    if (input.kind === "card") {
      const { expiry, holder, nickname, billingAddress } = input;
      return VaultRecordDetail.parse({ ...summary(row), expiry, holder, nickname, billingAddress });
    }
    return VaultRecordDetail.parse({ ...input, ...summary(row) });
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
    const data = await sealRecord(secrets, id, input);
    return summary(
      await prisma.vaultRecord.create({
        data: { id, ...scope(actor), kind: input.kind, ...data },
      }),
    );
  });
}

export function updateVaultRecord(
  { prisma, secrets }: VaultRecordDeps,
  actor: Actor,
  raw: unknown,
) {
  return protectRecordValues(() =>
    prisma.$transaction(async (tx) => {
      const { id, ...input } = checkRecordInput(VaultRecordUpdate.safeParse(raw));
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM vault_records
        WHERE id = ${id} AND "userId" = ${actor.userId} AND "spaceId" = ${actor.spaceId}
        FOR UPDATE
      `;
      if (locked.length === 0) throw notFound();
      const row = await tx.vaultRecord.findUniqueOrThrow({ where: { id } });
      if (row.kind !== input.kind) throw new ORPCError("BAD_REQUEST");

      let next: VaultRecordCreate;
      let previous: VaultRecordCreate | undefined;
      if (input.kind === "card") {
        previous = await openRecord(secrets, row);
        if (previous.kind !== "card") throw new ORPCError("INTERNAL_SERVER_ERROR");
        next = { ...input, number: input.number || previous.number };
      } else {
        next = input;
      }
      const data = await sealRecord(secrets, id, next, previous);
      return summary(await tx.vaultRecord.update({ where: { id }, data }));
    }),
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
