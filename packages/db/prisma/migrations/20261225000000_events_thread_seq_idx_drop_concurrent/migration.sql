-- Sole statement so DROP INDEX CONCURRENTLY runs outside an implicit transaction.
-- "events_threadId_seq_key" covers the same columns.
DROP INDEX CONCURRENTLY IF EXISTS "events_threadId_seq_idx";
