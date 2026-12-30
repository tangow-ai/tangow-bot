BEGIN;

ALTER TABLE "agent_secret_bots" ADD COLUMN "selectedByUserId" TEXT;
UPDATE "agent_secret_bots" AS selection
SET "selectedByUserId" = secret."createdByUserId"
FROM "agent_secrets" AS secret
WHERE selection."secretId" = secret."id";
ALTER TABLE "agent_secret_bots" ALTER COLUMN "selectedByUserId" SET NOT NULL;
ALTER TABLE "agent_secret_bots" ADD CONSTRAINT "agent_secret_bots_selectedByUserId_fkey"
  FOREIGN KEY ("selectedByUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "agent_secret_bots_selectedByUserId_idx" ON "agent_secret_bots"("selectedByUserId");

COMMIT;
