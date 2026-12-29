CREATE TABLE "home_widgets" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "home_widgets_userId_key" ON "home_widgets" ("userId");

CREATE TABLE "home_widget_versions" (
  "id" BIGSERIAL PRIMARY KEY,
  "widgetId" TEXT NOT NULL REFERENCES "home_widgets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "runId" TEXT NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "threadId" TEXT NOT NULL REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "input" JSONB NOT NULL,
  "frames" JSONB NOT NULL,
  "summary" TEXT,
  "format" INTEGER NOT NULL,
  "setAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3)
);

CREATE INDEX "home_widget_versions_widgetId_id_idx" ON "home_widget_versions" ("widgetId", "id");
CREATE INDEX "home_widget_versions_runId_idx" ON "home_widget_versions" ("runId");
CREATE INDEX "home_widget_versions_threadId_idx" ON "home_widget_versions" ("threadId");
