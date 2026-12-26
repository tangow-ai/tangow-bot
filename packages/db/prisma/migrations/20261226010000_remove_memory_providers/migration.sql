BEGIN;

DELETE FROM "secrets" AS secret
USING "space_memory_configs" AS config
WHERE secret."id" = config."secretId";

DROP TABLE "space_memory_configs";
ALTER TABLE "bots" DROP COLUMN "memoryScope";

COMMIT;
