import { randomInt } from "node:crypto";
import type { Prisma, PrismaClient } from "@tangow/db";
import { activeMemory, IsolationError, nightApps, visibleObservations } from "@tangow/db";
import { factKey, insertFact, lockFacts, requireMemorySpace } from "./facts.js";

export async function dismissObservation(
  db: PrismaClient,
  userId: string,
  id: string,
  promote = false,
) {
  return db.$transaction(async (tx) => {
    const row = (await visibleObservations(tx, userId)).find((r) => r.id === id);
    if (!row) throw new IsolationError();
    const { count } = await tx.observation.updateMany({
      where: { userId, id, dismissedAt: null, text: row.text },
      data: { dismissedAt: new Date() },
    });
    if (!count) throw new IsolationError();
    if (promote) {
      const bot = await tx.bot.findFirst({
        where: {
          userId,
          archivedAt: null,
          visibility: "private",
          space: { deletingAt: null, memberships: { some: { userId } } },
          primaryFor: { id: userId },
        },
        select: { id: true, spaceId: true },
      });
      if (!bot) throw new IsolationError();
      const key = factKey({ userId, botId: bot.id, spaceId: bot.spaceId }, row.text);
      await lockFacts(tx, [key]);
      const existing = await tx.memory.findFirst({ where: key });
      if (!existing) await insertFact(tx, { ...key, seenIn: row.seenIn });
      else if (existing.seenIn.length)
        await tx.memory.update({
          where: { id: existing.id },
          data: { seenIn: row.seenIn, createdAt: new Date() },
        });
    }
    return { ok: true as const };
  });
}

async function lockNightOwner(tx: Prisma.TransactionClient, userId: string, botId: string) {
  const owner = await tx.$queryRaw<
    unknown[]
  >`SELECT id FROM "user" WHERE id=${userId} AND "primaryBotId"=${botId} AND "dreamOn" FOR NO KEY UPDATE`;
  return owner.length > 0;
}

export function writeJournal(
  db: PrismaClient,
  botId: string,
  data: { userId: string; appId: string; from: Date; to: Date; text: string },
) {
  return db.$transaction(async (tx) => {
    const refused = { error: "Journal unavailable." };
    if (!(await lockNightOwner(tx, data.userId, botId))) return refused;
    const apps = await nightApps(tx, data.userId);
    if (!apps.some((a) => a.id === data.appId && a.nightRead)) return refused;
    const { userId, appId, from, to, text } = data;
    await tx.appJournal.upsert({
      where: { userId_appId_from: { userId, appId, from }, to },
      create: data,
      update: { text },
    });
    return { ok: true };
  });
}

type Insight =
  | { id?: string; text: string; seenIn: string[] }
  | { id: string; because?: string }
  | {
      content: string;
      date: Date;
      about: "user" | "space" | "bot";
      spaceId?: string;
      seenIn: string[];
      replaces?: string[];
    };

export function writeInsight(
  db: PrismaClient,
  scope: { userId: string; botId: string; spaceId: string },
  now: Date,
  edit: Insight,
) {
  const { userId, botId, spaceId } = scope;
  const refused = { error: "Unavailable or already dismissed." };
  return db.$transaction(async (tx) => {
    if (!(await lockNightOwner(tx, userId, botId))) return refused;
    if (!("seenIn" in edit)) {
      const where = { id: edit.id, userId, dismissedAt: null };
      const result = edit.because
        ? await tx.observation.updateMany({ where, data: { dismissedAt: now } })
        : await tx.observation.deleteMany({ where });
      return result.count ? { dropped: edit.id } : refused;
    }
    const seenIn = [...new Set(edit.seenIn)];
    const apps = await nightApps(tx, userId);
    if (!seenIn.length || !seenIn.every((id) => apps.some((a) => a.id === id && a.nightRead)))
      return refused;
    const text = "text" in edit ? edit.text : edit.content;
    if (
      (await tx.observation.findFirst({ where: { userId, text, dismissedAt: { not: null } } })) ||
      (await tx.memory.findFirst({ where: { userId, text, hiddenAt: { not: null } } }))
    )
      return refused;
    if ("text" in edit) {
      const data = { text, seenIn, lastSeenAt: now };
      const existing =
        edit.id ??
        (
          await tx.observation.findFirst({
            where: { userId, text, dismissedAt: null },
            select: { id: true },
          })
        )?.id;
      if (existing) {
        const { count } = await tx.observation.updateMany({
          where: { id: existing, userId, dismissedAt: null },
          data,
        });
        return count ? { id: existing } : refused;
      }
      if ((await visibleObservations(tx, userId)).length >= 50)
        return { error: "Drop a stale observation first." };
      const id = randomInt(36 ** 8)
        .toString(36)
        .padStart(8, "0");
      await tx.observation.create({ data: { ...data, id, userId, firstSeenAt: now } });
      return { id };
    }
    const ids = edit.replaces ?? [];
    if (edit.date > now) return { error: "Activity cannot be in the future." };
    const replaceable = { userId, ...activeMemory, createdAt: { lt: edit.date }, id: { in: ids } };
    const old = await tx.memory.findMany({ where: replaceable });
    if (old.length !== ids.length) return { error: "Only replace older active memories." };
    const target = old[0] ?? {
      userId,
      botId: edit.about === "bot" ? botId : null,
      spaceId: edit.about === "bot" ? spaceId : (edit.spaceId ?? null),
    };
    if (old.some((row) => row.botId !== target.botId || row.spaceId !== target.spaceId))
      return { error: "Replaced memories must share an audience." };
    if (!old.length && (edit.about === "space") !== !!edit.spaceId)
      return { error: "Specify space only for space memories." };
    if (target.spaceId) await requireMemorySpace(tx, userId, target.spaceId);
    const key = factKey(target, text);
    await lockFacts(tx, [key, ...old.map((r) => factKey(r, r.text))]);
    const existing = await tx.memory.findFirst({ where: { ...key, id: { notIn: ids } } });
    if (existing) {
      if (ids.length) return { error: "Include the matching memory in replaces." };
      return { id: existing.id };
    }
    const saved = await insertFact(tx, { ...key, seenIn, createdAt: edit.date });
    if (ids.length) {
      const { count } = await tx.memory.updateMany({
        where: replaceable,
        data: { replacedById: saved.id },
      });
      if (count !== ids.length) throw new IsolationError();
    }
    return saved;
  });
}
