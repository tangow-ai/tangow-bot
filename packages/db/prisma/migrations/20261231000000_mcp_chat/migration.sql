-- The provider seeds resources on insert only. Leave existing consents and tokens alone.
UPDATE "oauthResource"
SET "allowedScopes" = array_remove("allowedScopes", 'tangow:configure') || ARRAY['tangow:chat','tangow:configure']
WHERE "allowedScopes" @> ARRAY['tangow:configure'] AND NOT 'tangow:chat' = ANY("allowedScopes");

UPDATE "oauthClient"
SET scopes = array_remove(scopes, 'tangow:configure') || ARRAY['tangow:chat'] ||
  CASE WHEN 'tangow:configure' = ANY(scopes) THEN ARRAY['tangow:configure'] ELSE ARRAY[]::text[] END
WHERE NOT 'tangow:chat' = ANY(scopes);
