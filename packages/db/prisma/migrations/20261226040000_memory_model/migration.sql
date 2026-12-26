ALTER TABLE "user"
  ADD COLUMN "memoryModelProvider" TEXT,
  ADD COLUMN "memoryModelId" TEXT,
  ADD CONSTRAINT "user_memory_model_pair"
    CHECK (("memoryModelProvider" IS NULL) = ("memoryModelId" IS NULL));
