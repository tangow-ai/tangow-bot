-- A person's primary bot. Filled on the next load by ensurePrimaryBot, never here.
ALTER TABLE "user" ADD COLUMN "primaryBotId" TEXT;

CREATE UNIQUE INDEX "user_primaryBotId_key" ON "user"("primaryBotId");

ALTER TABLE "user" ADD CONSTRAINT "user_primaryBotId_fkey" FOREIGN KEY ("primaryBotId") REFERENCES "bots"("id") ON DELETE SET NULL ON UPDATE CASCADE;
