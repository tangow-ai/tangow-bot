import { Prisma } from "./client.js";

/** Only what was said in the thread, never a helper session or tool result. */
export const MESSAGE_ENTRY_TYPES = Prisma.sql`('user.message', 'assistant.text', 'bot.text')`;

export function ownBotThread(sharedBotIds: string[]) {
  return Prisma.sql`(t."memberBotId" IS NULL OR t."memberBotId" = ANY(${sharedBotIds}))`;
}

/** The person's direct thread, including a member thread while the bot is shared with them. */
export function botMessages(userId: string, sharedBotIds: string[]) {
  return Prisma.sql`
    FROM session_entries e
    INNER JOIN sessions s ON s.id = e."sessionId" AND s.kind = 'thread'
    INNER JOIN threads t ON t.id = s."threadId"
    INNER JOIN bots b ON b.id = COALESCE(t."botId", t."memberBotId")
    WHERE t."userId" = ${userId}
      AND ${ownBotThread(sharedBotIds)}
      AND b."archivedAt" IS NULL
      AND e.type IN ${MESSAGE_ENTRY_TYPES}`;
}

const voiceMessage = Prisma.sql`e.payload->>'voice' = 'true'`;
export const voiceAuthor = Prisma.sql`CASE WHEN ${voiceMessage} THEN
  CASE WHEN e.type = 'user.message' THEN 'microphone transcript' ELSE 'voice assistant' END
END`;

export const channelPersonMessage = Prisma.sql`e.type = 'user.message'
  AND (${voiceMessage}) IS NOT TRUE
  AND e.payload->>'source' IN ('app', 'card', 'steering')`;

export const personMessage = Prisma.sql`${channelPersonMessage}
  AND coalesce(e.payload->>'authorId', t."userId") = t."userId"`;
