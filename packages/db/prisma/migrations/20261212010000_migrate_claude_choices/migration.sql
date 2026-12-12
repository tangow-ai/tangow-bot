-- Match isClaudeModel, including Claude models sold through gateways.
CREATE FUNCTION pg_temp.claude_code_alias(provider TEXT, model_id TEXT)
RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE WHEN provider = 'anthropic' OR model_id ~* '(^|[.:/_-])claude($|[.:/_-])'
    THEN CASE
      WHEN model_id ILIKE '%opus%' THEN 'opus'
      WHEN model_id ILIKE '%haiku%' THEN 'haiku'
      ELSE 'sonnet'
    END
  END
$$;

UPDATE "bots" SET
  "modelProvider" = 'claude-code',
  "modelId" = pg_temp.claude_code_alias("modelProvider", "modelId"),
  "thinkingLevel" = NULL
WHERE "modelProvider" <> 'claude-code'
  AND pg_temp.claude_code_alias("modelProvider", "modelId") IS NOT NULL;

-- Keep credentials available for other uses, but retire the Pi default.
WITH retired AS (
  UPDATE "space_model_preferences" p SET "isDefault" = false
  FROM "user_model_credentials" c
  WHERE p."isDefault" AND p."credentialId" = c.id AND p."userId" = c."userId"
    AND pg_temp.claude_code_alias(c.provider, p."modelId") IS NOT NULL
  RETURNING p."spaceId", p."userId", pg_temp.claude_code_alias(c.provider, p."modelId") AS alias
)
UPDATE "space_members" m SET "claudeCodeModel" = retired.alias
FROM retired
WHERE m."userId" = retired."userId" AND m."spaceId" = retired."spaceId"
  AND NOT m."modelAuto" AND m."claudeCodeModel" IS NULL;

-- Preserve non-Claude assignments in mixed Pi Auto configurations.
DELETE FROM "space_model_categories" a USING "user_model_credentials" c
WHERE a."credentialId" = c.id AND a."userId" = c."userId"
  AND pg_temp.claude_code_alias(c.provider, a."modelId") IS NOT NULL;

DROP FUNCTION pg_temp.claude_code_alias(TEXT, TEXT);
