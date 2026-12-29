-- Each person places and hides the "Direct messages" group of a space for themselves.
ALTER TABLE "space_members" ADD COLUMN "directMessagesPosition" INTEGER;
ALTER TABLE "space_members" ADD COLUMN "directMessagesHidden" BOOLEAN NOT NULL DEFAULT false;
