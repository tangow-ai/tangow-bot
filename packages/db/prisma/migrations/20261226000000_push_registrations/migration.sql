BEGIN;
ALTER TABLE "deployment_settings" ADD COLUMN "pushTokensImported" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "push_registrations" (
    "id" SERIAL PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "sessionId" TEXT UNIQUE REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "token" TEXT NOT NULL UNIQUE
);

CREATE INDEX "push_registrations_userId_id_idx" ON "push_registrations"("userId", "id");
COMMIT;
