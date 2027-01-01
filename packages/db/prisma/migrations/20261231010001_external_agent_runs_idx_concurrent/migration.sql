-- Waits look up a request and its delegates together. Keep ordinary runs out of the index.
CREATE INDEX CONCURRENTLY "runs_externalAgentRunId_idx" ON runs ("externalAgentRunId")
WHERE "externalAgentRunId" IS NOT NULL;
