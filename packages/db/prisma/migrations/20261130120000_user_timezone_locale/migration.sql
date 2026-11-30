-- The person's time zone and UI language, sent by their device.
ALTER TABLE "user" ADD COLUMN "timezone" TEXT;
ALTER TABLE "user" ADD COLUMN "locale" TEXT;
