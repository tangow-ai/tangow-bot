-- Each person can silence a group's notifications for themselves.
ALTER TABLE "chat_group_people" ADD COLUMN "muted" BOOLEAN NOT NULL DEFAULT false;
