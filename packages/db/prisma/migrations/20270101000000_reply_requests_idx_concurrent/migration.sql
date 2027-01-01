-- Only questions and their resolutions participate in the Your turn lookup.
CREATE INDEX CONCURRENTLY "session_entries_your_turn_idx" ON "session_entries" ("runId", "sessionId")
  WHERE type = 'assistant.text' AND payload ? 'yourTurn';
