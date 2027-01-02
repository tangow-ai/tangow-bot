ALTER TABLE "home_widgets"
  ADD COLUMN "groupId" TEXT REFERENCES "chat_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "home_widgets_groupId_idx" ON "home_widgets" ("groupId");

UPDATE "home_widgets" "widget" SET "groupId" = "thread"."groupId"
FROM "home_widget_versions" "first"
JOIN "threads" "thread" ON "thread"."id" = "first"."threadId"
WHERE "widget"."defaultOf" IS NULL
  AND "first"."id" = (
    SELECT min("id") FROM "home_widget_versions" WHERE "widgetId" = "widget"."id"
  );
