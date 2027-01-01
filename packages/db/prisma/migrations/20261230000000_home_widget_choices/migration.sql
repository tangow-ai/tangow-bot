ALTER TABLE "home_widgets"
  ADD COLUMN "defaultOf" TEXT,
  ADD COLUMN "spaceId" TEXT REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN "botId" TEXT REFERENCES "bots"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD COLUMN "title" TEXT;

UPDATE "home_widgets" SET "defaultOf" = "userId";
CREATE UNIQUE INDEX "home_widgets_defaultOf_key" ON "home_widgets" ("defaultOf");
CREATE INDEX "home_widgets_userId_idx" ON "home_widgets" ("userId");
DROP INDEX "home_widgets_userId_key";

ALTER TABLE "home_widgets" ADD CONSTRAINT "home_widgets_kind" CHECK (
  ("defaultOf" IS NOT NULL AND "defaultOf" = "userId" AND "spaceId" IS NULL AND "botId" IS NULL AND "title" IS NULL)
  OR ("defaultOf" IS NULL AND "spaceId" IS NOT NULL AND "title" IS NOT NULL)
);
