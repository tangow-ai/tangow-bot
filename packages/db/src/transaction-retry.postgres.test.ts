import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "./client.js";
import { createDb, Prisma } from "./client.js";
import { withTransactionRetry } from "./transaction-retry.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("serializable transaction retry (PostgreSQL)", () => {
  const id = `tx-retry-${process.pid}-${Date.now()}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const db = createDb(databaseUrl!, { poolMax: 4 });
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.organization.create({
      data: { id, name: "Retry", slug: id, createdAt: new Date() },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id } });
    await close();
  });

  it("replays a writer that Postgres refused for a concurrent one", async () => {
    // Both count the organisation's spaces before either adds one, as a space's creation does.
    let bothReadDone = () => {};
    const bothRead = new Promise<void>((resolve) => {
      bothReadDone = resolve;
    });
    let reads = 0;
    let attempts = 0;
    const addSpace = (name: string) =>
      withTransactionRetry(() =>
        prisma.$transaction(
          async (tx) => {
            attempts += 1;
            await tx.space.count({ where: { organizationId: id } });
            reads += 1;
            if (reads === 2) bothReadDone();
            await bothRead;
            await tx.space.create({
              data: { id: `${id}-${name}-${attempts}`, organizationId: id, name },
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      );

    await Promise.all([addSpace("A"), addSpace("B")]);

    expect(attempts).toBe(3);
    expect(await prisma.space.count({ where: { organizationId: id } })).toBe(2);
  });
});
