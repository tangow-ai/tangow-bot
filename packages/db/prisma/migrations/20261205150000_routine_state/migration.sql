-- A recurring routine's notes for its next run: what it already reported or last saw.
ALTER TABLE "routines" ADD COLUMN "state" TEXT;
