-- Only the primary bot sits above the spaces now, and it needs no flag: every other bot returns to its space.
DROP INDEX IF EXISTS "bots_spaceId_userId_archivedAt_pinned_updatedAt_idx";

ALTER TABLE "bots" DROP COLUMN "pinned";

CREATE INDEX "bots_spaceId_userId_archivedAt_updatedAt_idx" ON "bots"("spaceId", "userId", "archivedAt", "updatedAt");
