-- The primary bot's wakes: routines whose prompt Tangow writes, hidden from every routine list.
ALTER TABLE "routines" ADD COLUMN "internal" TEXT;

CREATE INDEX "routines_userId_internal_createdAt_idx" ON "routines"("userId", "internal", "createdAt");
