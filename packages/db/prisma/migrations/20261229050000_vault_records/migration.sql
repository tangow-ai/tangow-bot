CREATE TYPE "VaultRecordKind" AS ENUM ('card', 'contact');

CREATE TABLE "vault_records" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "kind" "VaultRecordKind" NOT NULL,
    "label" TEXT NOT NULL,
    "last4" TEXT,
    "ciphertext" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vault_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "vault_records_userId_spaceId_idx" ON "vault_records"("userId", "spaceId");
CREATE INDEX "vault_records_spaceId_idx" ON "vault_records"("spaceId");

ALTER TABLE "vault_records" ADD CONSTRAINT "vault_records_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vault_records" ADD CONSTRAINT "vault_records_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
