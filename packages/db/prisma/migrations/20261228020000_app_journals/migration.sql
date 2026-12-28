CREATE TABLE "app_journals" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "appId" TEXT NOT NULL,
  "from" TIMESTAMP(3) NOT NULL,
  "to" TIMESTAMP(3) NOT NULL,
  "text" TEXT NOT NULL
);

CREATE UNIQUE INDEX "app_journals_userId_appId_from_key" ON "app_journals" ("userId", "appId", "from");
