-- The proxy a computer's Chrome exits through (normalized scheme://host:port); null means direct.
ALTER TABLE "computers" ADD COLUMN "browserProxy" TEXT;
