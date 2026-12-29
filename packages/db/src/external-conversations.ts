import type {
  Actor,
  AutomatedSender,
  ExternalConversation,
  ExternalConversationPolicy,
} from "@tangow/contracts";
import { AutomatedSenderPoliciesSchema } from "@tangow/contracts";
import type { PrismaClient } from "./client.js";
import { IsolationError } from "./scope.js";
import { sessionPreviews } from "./thread-listing.js";

/**
 * The bots among each conversation's last 100 bot messages, latest first. Raw SQL, because Prisma
 * applies a nested `take` in memory after it has loaded every message. The ids are not checked
 * here: pass only conversations the actor may read.
 */
async function automatedSenders(
  prisma: PrismaClient,
  conversationIds: string[],
): Promise<Map<string, AutomatedSender[]>> {
  if (conversationIds.length === 0) return new Map();
  const messages = await prisma.$queryRaw<
    { conversationId: string; senderId: string; senderName: string }[]
  >`
    SELECT c.id AS "conversationId", m."senderId", m."senderName"
    FROM unnest(${conversationIds}::text[]) AS c(id)
    CROSS JOIN LATERAL (
      SELECT "senderId", "senderName", "createdAt"
      FROM external_messages
      WHERE "externalConversationId" = c.id AND "senderIsBot"
      ORDER BY "createdAt" DESC
      LIMIT 100) m
    ORDER BY m."createdAt" DESC`;
  const senders = new Map<string, Map<string, AutomatedSender>>();
  for (const { conversationId, senderId, senderName } of messages) {
    const known = senders.get(conversationId) ?? new Map<string, AutomatedSender>();
    senders.set(conversationId, known.set(senderId, { id: senderId, name: senderName }));
  }
  return new Map([...senders].map(([id, known]) => [id, [...known.values()]]));
}

export function createExternalConversationRepos(prisma: PrismaClient) {
  return {
    async listForSpaces(actor: Actor, spaceIds: string[]): Promise<ExternalConversation[]> {
      if (spaceIds.length === 0) return [];
      const conversations = await prisma.externalConversation.findMany({
        where: {
          spaceId: { in: spaceIds },
          userId: actor.userId,
          bot: { archivedAt: null },
          thread: { isNot: null },
        },
        select: {
          id: true,
          spaceId: true,
          botId: true,
          provider: true,
          displayName: true,
          participantNames: true,
          teamChatAmbientEnabled: true,
          teamChatRules: true,
          automatedSenderPolicies: true,
          updatedAt: true,
          thread: { select: { id: true, unread: true, sessionId: true } },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      });
      const [senders, previews] = await Promise.all([
        automatedSenders(
          prisma,
          conversations.map((conversation) => conversation.id),
        ),
        sessionPreviews(
          prisma,
          conversations.flatMap((conversation) => conversation.thread?.sessionId ?? []),
        ),
      ]);
      // A conversation deleted between the read of the conversations and of their threads is gone.
      return conversations.flatMap((conversation) => {
        if (!conversation.thread) return [];
        return {
          id: conversation.id,
          spaceId: conversation.spaceId,
          botId: conversation.botId,
          provider: conversation.provider,
          displayName: conversation.displayName,
          participantNames: conversation.participantNames,
          teamChatAmbientEnabled: conversation.teamChatAmbientEnabled,
          teamChatRules: conversation.teamChatRules,
          automatedSenderPolicies: AutomatedSenderPoliciesSchema.parse(
            conversation.automatedSenderPolicies,
          ),
          automatedSenders: senders.get(conversation.id) ?? [],
          threadId: conversation.thread.id,
          preview: previews.get(conversation.thread.sessionId) ?? "",
          unread: conversation.thread.unread,
          updatedAt: conversation.updatedAt.toISOString(),
        };
      });
    },

    async updatePolicy(
      actor: Actor,
      externalConversationId: string,
      policy: ExternalConversationPolicy,
    ): Promise<ExternalConversationPolicy> {
      const result = await prisma.externalConversation.updateMany({
        where: {
          id: externalConversationId,
          spaceId: actor.spaceId,
          userId: actor.userId,
        },
        data: policy,
      });
      if (result.count !== 1) throw new IsolationError();
      return policy;
    },
  };
}
