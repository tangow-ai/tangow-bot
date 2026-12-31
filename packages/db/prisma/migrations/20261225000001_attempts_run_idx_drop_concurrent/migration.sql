-- Sole statement so DROP INDEX CONCURRENTLY runs outside an implicit transaction.
-- "attempts_runId_fence_key" starts with the same column.
DROP INDEX CONCURRENTLY IF EXISTS "attempts_runId_idx";
