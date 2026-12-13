-- ChatGPT models now run on the Codex harness, signed in with the same ChatGPT connection.
-- SQL cannot read the Pi catalog, so this lists its `openai-codex` models at the time of writing.
-- Any other ID stays on Pi, where it still runs, rather than becoming an unknown Codex model.
CREATE FUNCTION pg_temp.codex_model(model_id TEXT)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
  SELECT model_id IN (
    'gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra',
    'gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol'
  )
$$;

UPDATE "bots" SET "modelProvider" = 'codex'
WHERE "modelProvider" = 'openai-codex' AND pg_temp.codex_model("modelId");

-- The Pi default stays: direct-model features such as compaction still run on it.
WITH defaults AS (
  SELECT DISTINCT ON (p."spaceId", p."userId") p."spaceId", p."userId", p."modelId", c.provider
  FROM "space_model_preferences" p
  JOIN "user_model_credentials" c ON c.id = p."credentialId" AND c."userId" = p."userId"
  WHERE p."isDefault"
  ORDER BY p."spaceId", p."userId", p."updatedAt" DESC, p.id DESC
)
UPDATE "space_members" m SET "agentHarness" = 'codex', "harnessModel" = d."modelId"
FROM defaults d
WHERE m."spaceId" = d."spaceId" AND m."userId" = d."userId"
  AND d.provider = 'openai-codex' AND pg_temp.codex_model(d."modelId")
  AND m."agentHarness" = 'pi-native' AND m."harnessModel" IS NULL AND NOT m."modelAuto";

DROP FUNCTION pg_temp.codex_model(TEXT);
