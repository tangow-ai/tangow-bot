ALTER TABLE runs
  ADD COLUMN "externalAgentRunId" TEXT,
  ADD COLUMN "externalAgentStoppedAt" TIMESTAMP(3);
