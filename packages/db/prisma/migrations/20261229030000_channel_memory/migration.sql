ALTER TABLE "memories"
  ADD COLUMN "groupId" TEXT REFERENCES "chat_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  DROP CONSTRAINT "memories_level_check",
  ADD CONSTRAINT "memories_level_check" CHECK (
    ("groupId" IS NULL AND (
      ("botId" IS NOT NULL AND "spaceId" IS NOT NULL) OR
      ("botId" IS NULL AND "userId" IS NOT NULL)
    )) OR
    ("groupId" IS NOT NULL AND "spaceId" IS NOT NULL AND "userId" IS NULL AND "botId" IS NULL)
  );

CREATE INDEX "memories_groupId_idx" ON "memories" ("groupId");
