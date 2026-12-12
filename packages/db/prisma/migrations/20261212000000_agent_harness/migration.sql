ALTER TABLE "spaces" ADD COLUMN "agentHarness" TEXT NOT NULL DEFAULT 'pi-native';
ALTER TABLE "runs" ADD COLUMN "agentHarness" TEXT;
