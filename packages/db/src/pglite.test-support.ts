import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "./client.js";
import { createDb } from "./client.js";

const MIGRATIONS = new URL("../prisma/migrations/", import.meta.url);
const SNAPSHOTS = new URL("../node_modules/.cache/pglite/", import.meta.url);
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

/**
 * The data directory of a migrated database. Creating one and running every migration takes far
 * longer than loading this, so it is kept on disk under a hash of what it was made from.
 */
async function readSnapshot(): Promise<Blob> {
  const hash = createHash("sha256").update("without templates");
  // pnpm puts the package's version in this path.
  hash.update(createRequire(import.meta.url).resolve("@electric-sql/pglite"));
  for (const name of await migrationNames()) hash.update(`\0${name}\0${await migrationSql(name)}`);
  const file = fileURLToPath(new URL(`${hash.digest("hex")}.tar.gz`, SNAPSHOTS));
  const saved = await readFile(file).catch(() => undefined);
  if (saved) return new Blob([gunzipSync(saved)]);
  const pglite = await PGlite.create();
  for (const name of await migrationNames()) await applyMigration(pglite, name);
  // Nearly half the files each test would load are the templates Postgres copies new databases from.
  await pglite.exec("UPDATE pg_database SET datistemplate = false");
  for (const name of ["template0", "template1"]) await pglite.exec(`DROP DATABASE ${name}`);
  await pglite.exec("CHECKPOINT");
  const dump = await pglite.dumpDataDir("none");
  await pglite.close();
  // Test files run in parallel processes: a rename never shows another one half a file.
  const draft = `${file}.${process.pid}`;
  await mkdir(SNAPSHOTS, { recursive: true });
  await writeFile(draft, gzipSync(new Uint8Array(await dump.arrayBuffer()), { level: 1 }));
  await rename(draft, file);
  return dump;
}

let snapshot: Promise<Blob> | undefined;

async function servePglite(migrate?: (pglite: PGlite) => Promise<void>) {
  snapshot ??= migrate ? undefined : readSnapshot();
  const pglite = await PGlite.create(migrate ? {} : { loadDataDir: await snapshot });
  await migrate?.(pglite);
  const server = new PGLiteSocketServer({
    db: wholeQueries(pglite),
    port: 0,
    maxConnections: CONNECTIONS,
  });
  await server.start();
  return {
    address: server.getServerConn(),
    async stop() {
      await server.stop();
      await pglite.close();
    },
  };
}

/** Migrated to the latest schema, unless `migrate` stops it somewhere else. */
export async function openPgliteDatabase(
  migrate?: (pglite: PGlite) => Promise<void>,
): Promise<PgliteDatabase> {
  let served: Awaited<ReturnType<typeof servePglite>> | undefined = await servePglite(migrate);
  const { prisma, pool } = createDb(`postgresql://postgres@${served.address}/postgres`, {
    poolMax: CONNECTIONS,
  });
  return {
    prisma,
    async close() {
      await prisma.$disconnect();
      await pool.end();
      await served?.stop();
      // Vitest keeps every mock until the file ends, and a mock can hold the test's database. Its
      // 130 MB of memory must not stay with it.
      served = undefined;
    },
  };
}
