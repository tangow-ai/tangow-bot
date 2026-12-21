-- Only direct Anthropic connections move to Claude Code. Gateways keep their model IDs.
CREATE FUNCTION pg_temp.claude_code_alias(model_id TEXT)
RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE
    WHEN model_id ILIKE '%opus%' THEN 'opus'
    WHEN model_id ILIKE '%haiku%' THEN 'haiku'
    ELSE 'sonnet'
  END
$$;

UPDATE "bots" SET
  "modelProvider" = 'claude-code',
  "modelId" = pg_temp.claude_code_alias("modelId"),
  "thinkingLevel" = NULL
WHERE "modelProvider" = 'anthropic';

-- Keep credentials available for other uses, but retire the Pi default.
WITH retired AS (
  UPDATE "space_model_preferences" p SET "isDefault" = false
  FROM "user_model_credentials" c
  WHERE p."isDefault" AND p."credentialId" = c.id AND p."userId" = c."userId"
    AND c.provider = 'anthropic'
  RETURNING p."spaceId", p."userId", pg_temp.claude_code_alias(p."modelId") AS alias
)
UPDATE "space_members" m SET "claudeCodeModel" = retired.alias
FROM retired
WHERE m."userId" = retired."userId" AND m."spaceId" = retired."spaceId"
  AND NOT m."modelAuto" AND m."claudeCodeModel" IS NULL;

-- Keep Pi Auto assignments through other providers.
DELETE FROM "space_model_categories" a USING "user_model_credentials" c
WHERE a."credentialId" = c.id AND a."userId" = c."userId"
  AND c.provider = 'anthropic';

DROP FUNCTION pg_temp.claude_code_alias(TEXT);
