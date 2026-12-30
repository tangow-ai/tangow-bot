ALTER TABLE "home_widgets"
  ADD COLUMN "groupId" TEXT REFERENCES "chat_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "home_widgets_groupId_idx" ON "home_widgets" ("groupId");
