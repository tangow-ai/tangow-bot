CREATE INDEX CONCURRENTLY "session_entries_question_resolved_idx" ON "session_entries" ("sessionId", (payload ->> 'target'))
  WHERE type = 'question.resolved';
