BEGIN;

ALTER TABLE "bot_secrets" ADD COLUMN "allBots" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "bot_secret_bots" (
    "secretId" TEXT NOT NULL REFERENCES "bot_secrets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "botId" TEXT NOT NULL REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "bot_secret_bots_pkey" PRIMARY KEY ("secretId", "botId")
);
CREATE INDEX "bot_secret_bots_botId_idx" ON "bot_secret_bots"("botId");

INSERT INTO "bot_secret_bots" ("secretId", "botId")
SELECT "id", "botId" FROM "bot_secrets" WHERE "botId" IS NOT NULL;

UPDATE "bot_secrets" SET "allBots" = true WHERE "botId" IS NULL;

COMMIT;
