import { createDb } from "../packages/db/src/client.js";
import { convertMemories, purgeConvertedRevisions } from "../packages/memory/src/convert.js";

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if (
    !process.env.DATABASE_URL ||
    rest.length ||
    (mode !== "--dry-run" && mode !== "--apply" && mode !== "--purge-revisions")
  ) {
    throw new Error();
  }
  const { prisma, pool } = createDb(process.env.DATABASE_URL);
  try {
    const counts =
      mode === "--purge-revisions"
        ? await purgeConvertedRevisions(prisma)
        : await convertMemories(prisma, mode === "--apply" ? "apply" : "dry-run");
    console.log(JSON.stringify(counts));
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

// Database errors and invalid arguments can include private data.
main().catch(() => {
  console.error(
    "Memory conversion stopped. Check DATABASE_URL, schema and mode (--dry-run, --apply or --purge-revisions).",
  );
  process.exitCode = 1;
});
