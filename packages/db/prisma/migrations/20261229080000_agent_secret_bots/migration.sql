BEGIN;

ALTER TABLE "agent_secrets" ADD COLUMN "allBots" BOOLEAN NOT NULL DEFAULT false;
UPDATE "agent_secrets" SET "allBots" = true;

CREATE TABLE "agent_secret_bots" (
    "secretId" TEXT NOT NULL REFERENCES "agent_secrets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "botId" TEXT NOT NULL REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "agent_secret_bots_pkey" PRIMARY KEY ("secretId", "botId")
);
CREATE INDEX "agent_secret_bots_botId_idx" ON "agent_secret_bots"("botId");

COMMIT;
