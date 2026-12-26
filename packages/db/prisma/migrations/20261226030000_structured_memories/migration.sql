CREATE TABLE "memories" (
  "id" VARCHAR(8) PRIMARY KEY,
  "userId" TEXT REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "spaceId" TEXT REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "botId" TEXT REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "text" TEXT NOT NULL,
  "sourceMessageId" TEXT REFERENCES "session_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "sourceThreadId" TEXT REFERENCES "threads"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "replacedById" VARCHAR(8) REFERENCES "memories"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "memories_level_check" CHECK (
    ("botId" IS NOT NULL AND "spaceId" IS NOT NULL) OR
    ("botId" IS NULL AND "userId" IS NOT NULL)
  )
);

CREATE INDEX "memories_active_idx" ON "memories" ("userId", "spaceId", "botId", "createdAt" DESC)
  WHERE "replacedById" IS NULL;

-- Cascades and source cleanup also visit superseded rows.
CREATE INDEX "memories_userId_idx" ON "memories" ("userId");
CREATE INDEX "memories_spaceId_idx" ON "memories" ("spaceId");
CREATE INDEX "memories_botId_idx" ON "memories" ("botId");
CREATE INDEX "memories_sourceMessageId_idx" ON "memories" ("sourceMessageId");
CREATE INDEX "memories_sourceThreadId_idx" ON "memories" ("sourceThreadId");
CREATE INDEX "memories_replacedById_idx" ON "memories" ("replacedById");
