ALTER TABLE "user"
  ADD COLUMN "nightModelProvider" TEXT,
  ADD COLUMN "nightModelId" TEXT,
  ADD COLUMN "nightStartedAt" TIMESTAMP(3),
  ADD COLUMN "nightEndedAt" TIMESTAMP(3),
  ADD COLUMN "nightFailed" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "user_night_model_pair"
    CHECK (("nightModelProvider" IS NULL) = ("nightModelId" IS NULL));
