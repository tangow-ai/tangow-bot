-- The resource and the clients registered before keep the scopes they were stored with, so neither
-- could ask for a conversation. This grants nothing: each person still consents to the scopes.
UPDATE "oauthResource"
SET "allowedScopes" = "allowedScopes" || ARRAY['tangow:read', 'tangow:chat']
WHERE 'tangow:configure' = ANY ("allowedScopes") AND NOT 'tangow:read' = ANY ("allowedScopes");

UPDATE "oauthClient"
SET "scopes" = "scopes" || ARRAY['tangow:read', 'tangow:chat']
WHERE 'tangow:configure' = ANY ("scopes") AND NOT 'tangow:read' = ANY ("scopes");
