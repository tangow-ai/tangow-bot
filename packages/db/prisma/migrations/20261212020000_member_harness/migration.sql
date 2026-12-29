BEGIN;
ALTER TABLE "space_members" RENAME COLUMN "claudeCodeModel" TO "harnessModel";
ALTER TABLE "space_members" ADD COLUMN "agentHarness" TEXT NOT NULL DEFAULT 'pi-native';

-- The active mode lives only in modelAuto. Pi's fixed model stays on its credential.
UPDATE "space_members"
SET "agentHarness" = 'claude-code',
    "modelAuto" = "harnessModel" = 'auto',
    "harnessModel" = NULLIF("harnessModel", 'auto')
WHERE "harnessModel" IS NOT NULL;
COMMIT;
