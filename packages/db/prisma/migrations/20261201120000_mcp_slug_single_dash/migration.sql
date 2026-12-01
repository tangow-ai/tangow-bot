-- A primary bot names a server's tools `mcp__<slug>--<space>__<tool>`, so an ordinary slug may no
-- longer hold "--": it could name the same tool as another server, and carry its rules there.
-- Each such slug collapses its runs of dashes, with a numbered tail when the person already has
-- that slug in the space, and the person's tool rules there follow the new name.
DO $$
DECLARE
  server RECORD;
  base TEXT;
  candidate TEXT;
  n INT;
  old_prefix TEXT;
  new_prefix TEXT;
BEGIN
  FOR server IN
    SELECT "id", "spaceId", "userId", "slug" FROM "mcp_servers" WHERE "slug" LIKE '%--%' ORDER BY "id"
  LOOP
    base := regexp_replace(server."slug", '-{2,}', '-', 'g');
    candidate := base;
    n := 2;
    WHILE EXISTS (
      SELECT 1 FROM "mcp_servers"
      WHERE "spaceId" = server."spaceId" AND "userId" = server."userId" AND "slug" = candidate
    ) LOOP
      candidate := regexp_replace(left(base, 63 - length(n::text)), '-+$', '') || '-' || n;
      n := n + 1;
    END LOOP;
    UPDATE "mcp_servers" SET "slug" = candidate WHERE "id" = server."id";

    old_prefix := 'mcp__' || server."slug" || '__';
    new_prefix := 'mcp__' || candidate || '__';
    -- A rule the person already has on the new name stands.
    DELETE FROM "action_approval_rules" old
    WHERE old."spaceId" = server."spaceId" AND old."createdByUserId" = server."userId"
      AND old."matchKind" = 'tool' AND starts_with(lower(old."matchValue"), old_prefix)
      AND EXISTS (
        SELECT 1 FROM "action_approval_rules" kept
        WHERE kept."spaceId" = old."spaceId" AND kept."createdByUserId" = old."createdByUserId"
          AND kept."effect" = old."effect" AND kept."matchKind" = 'tool'
          AND kept."matchValue" = new_prefix || substr(old."matchValue", length(old_prefix) + 1)
      );
    UPDATE "action_approval_rules"
    SET "matchValue" = new_prefix || substr("matchValue", length(old_prefix) + 1)
    WHERE "spaceId" = server."spaceId" AND "createdByUserId" = server."userId"
      AND "matchKind" = 'tool' AND starts_with(lower("matchValue"), old_prefix);
  END LOOP;
END $$;
