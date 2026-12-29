BEGIN;

DELETE FROM "vault_records";

ALTER TABLE "vault_records"
    ADD COLUMN "contactLabel" TEXT,
    ADD COLUMN "instructions" TEXT,
    ADD COLUMN "billingContactId" TEXT,
    ADD COLUMN "allBots" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "vault_record_bots" (
    "recordId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    CONSTRAINT "vault_record_bots_pkey" PRIMARY KEY ("recordId", "botId")
);

CREATE INDEX "vault_records_billingContactId_idx" ON "vault_records"("billingContactId");
CREATE INDEX "vault_record_bots_botId_idx" ON "vault_record_bots"("botId");

ALTER TABLE "vault_records" ADD CONSTRAINT "vault_records_billingContactId_fkey" FOREIGN KEY ("billingContactId") REFERENCES "vault_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vault_record_bots" ADD CONSTRAINT "vault_record_bots_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "vault_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vault_record_bots" ADD CONSTRAINT "vault_record_bots_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
