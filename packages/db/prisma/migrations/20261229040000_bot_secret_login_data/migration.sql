ALTER TABLE "bot_secrets"
ADD COLUMN "otherOrigins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "instructions" TEXT;
