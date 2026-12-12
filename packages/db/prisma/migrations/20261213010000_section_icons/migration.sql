BEGIN;
ALTER TABLE "bot_sections" ADD COLUMN "icon" TEXT NOT NULL DEFAULT 'briefcase';

-- Existing sections get distinct icons per (space, person): the n-th one in
-- display order takes the n-th catalog icon, wrapping after eight.
UPDATE "bot_sections" AS section
SET "icon" = (ARRAY['briefcase', 'house', 'beanies', 'safe', 'suitcase', 'book', 'bulb', 'clay'])[
  (ranked.n - 1) % 8 + 1
]
FROM (
  SELECT id, row_number() OVER (
    PARTITION BY "spaceId", "userId" ORDER BY position, "createdAt", id
  ) AS n
  FROM "bot_sections"
) AS ranked
WHERE section.id = ranked.id;
COMMIT;
