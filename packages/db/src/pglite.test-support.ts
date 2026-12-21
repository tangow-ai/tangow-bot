import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "./client.js";
import { createDb } from "./client.js";

const MIGRATIONS = new URL("../prisma/migrations/", import.meta.url);
const CONNECTIONS = 4;

/**
 * An in-memory Postgres for tests: PGlite with the repository's migration SQL applied, served over
 * the wire protocol so Prisma talks to it as it talks to Postgres. PGlite runs one transaction at
 * a time, so concurrent transactions here serialize instead of contending for row locks.
 */
export interface PgliteDatabase {
  prisma: PrismaClient;
  close(): Promise<void>;
}

export async function migrationNames(): Promise<string[]> {
  const entries = await readdir(MIGRATIONS, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export async function migrationSql(name: string): Promise<string> {
  return readFile(new URL(`${name}/migration.sql`, MIGRATIONS), "utf8");
}

export async function applyMigration(pglite: PGlite, name: string): Promise<void> {
  await pglite.exec(await migrationSql(name));
}

/** Parse, Bind, Describe, Execute, Close and Flush: the messages of a query that Sync ends. */
const EXTENDED_QUERY = new Set(["P", "B", "D", "E", "C", "H"].map((type) => type.charCodeAt(0)));

/**
 * The socket server runs its connections' messages one at a time on PGlite's single session, and
 * only keeps to one connection while a transaction is open. Two connections' queries could then
 * interleave and share the session's unnamed statement and portal, so one of them read no rows.
 * Reporting a query that has not reached its Sync as an open transaction keeps it whole.
 */
function wholeQueries(pglite: PGlite): PGlite {
  let queryOpen = false;
  return new Proxy(pglite, {
    get(target, key) {
      if (key === "isInTransaction") return () => queryOpen || target.isInTransaction();
      if (key === "execProtocolRawStream") {
        return (...args: Parameters<PGlite["execProtocolRawStream"]>) => {
          queryOpen = EXTENDED_QUERY.has(args[0][0] ?? 0);
          return target.execProtocolRawStream(...args);
        };
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export async function openPgliteDatabase(
  migrate: (pglite: PGlite) => Promise<void> = async (pglite) => {
    for (const name of await migrationNames()) await applyMigration(pglite, name);
  },
): Promise<PgliteDatabase> {
  const pglite = await PGlite.create();
  await migrate(pglite);
  const server = new PGLiteSocketServer({
    db: wholeQueries(pglite),
    port: 0,
    maxConnections: CONNECTIONS,
  });
  await server.start();
  const { prisma, pool } = createDb(`postgresql://postgres@${server.getServerConn()}/postgres`, {
    poolMax: CONNECTIONS,
  });
  return {
    prisma,
    async close() {
      await prisma.$disconnect();
      await pool.end();
      await server.stop();
      await pglite.close();
    },
  };
}
