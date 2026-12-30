import { isWakeKind, runStartedByUser } from "@tangow/core";
import type { PrismaClient, Run, SessionEntry } from "@tangow/db";

type Output = Pick<SessionEntry, "sessionId" | "seq" | "type" | "runId" | "payload">;

export async function credentialConversationTrusted(
  db: Pick<PrismaClient, "run" | "sessionEntry">,
  run: Pick<Run, "id" | "userId" | "sourceMessageId" | "createdAt">,
  thread: { sessionId: string; userId: string },
  vaultOutputs?: Output[],
): Promise<boolean> {
  const vault = vaultOutputs !== undefined;
  const source =
    !vault && run.sourceMessageId
      ? await db.sessionEntry.findUnique({
          where: { id: run.sourceMessageId },
          select: { sessionId: true, seq: true },
        })
      : null;
  const outputs =
    vaultOutputs ??
    (await db.sessionEntry.findMany({
      where: {
        sessionId: thread.sessionId,
        ...(source?.sessionId === thread.sessionId
          ? { seq: { gt: source.seq } }
          : { createdAt: { gte: run.createdAt } }),
        type: { in: ["assistant.text", "bot.text", "handoff", "helper.report", "helper.question"] },
        OR: [{ runId: null }, { runId: { not: run.id } }],
      },
      select: { sessionId: true, seq: true, type: true, runId: true, payload: true },
    }));
  const include = { sourceMessage: true, routine: true } as const;
  const loadAuthor = (id: string) => db.run.findUnique({ where: { id }, include });
  const newestByWriter = new Map<string, { id: string; helper: boolean; output: Output }>();
  for (const output of outputs) {
    const helper = output.type === "helper.report" || output.type === "helper.question";
    const id = helper ? (output.payload as { helperId?: unknown } | null)?.helperId : output.runId;
    if (typeof id !== "string") return false;
    if (id === run.id && !helper) continue;
    const key = JSON.stringify([output.sessionId, output.type === "handoff", id]);
    if ((newestByWriter.get(key)?.output.seq ?? -1) < output.seq)
      newestByWriter.set(key, { id, helper, output });
  }
  for (const { id, helper, output } of newestByWriter.values()) {
    let author = await loadAuthor(id);
    if (author?.parentRunId === run.id) continue;
    if (!vault && helper) {
      author = author?.parentRunId ? await loadAuthor(author.parentRunId) : null;
    }
    if (!vault && author?.trigger === "follow_up" && author.sourceMessage?.type === "handoff") {
      if (output.type === "handoff") return false;
      const sender = author.sourceMessage.runId;
      author = sender ? await loadAuthor(sender) : null;
    }
    if (!author || (vault && author.userId !== run.userId) || author.parentRunId) return false;
    const origin = author.sourceMessage;
    const appFollowUp =
      origin?.sessionId === output.sessionId &&
      origin.type === "user.message" &&
      (origin.payload as { source?: string } | null)?.source === "app";
    if (
      !vault &&
      !runStartedByUser({ trigger: author.trigger, sourceRole: appFollowUp ? "user" : null }) &&
      !(
        author.trigger === "routine" &&
        author.routinePromptTrusted &&
        author.routine?.userId === author.userId &&
        !author.routine.untrustedPrompt &&
        !isWakeKind(author.routine.internal)
      )
    )
      return false;

    // A follow-up stores the last delivery in its batch. Its predecessor bounds the whole batch.
    const start =
      author.trigger === "follow_up"
        ? await db.run.findFirst({
            where: {
              threadId: author.threadId,
              botId: author.botId,
              userId: author.userId,
              parentRunId: null,
              createdAt: { lt: author.createdAt },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            include,
          })
        : author;
    if (!start) return false;
    const boundary = start.sourceMessage;
    const deliveries = await db.sessionEntry.findMany({
      where: {
        sessionId: output.sessionId,
        seq: {
          lt: output.seq,
          gt: boundary?.sessionId === output.sessionId ? boundary.seq : undefined,
        },
        createdAt: boundary?.sessionId === output.sessionId ? undefined : { gte: start.createdAt },
        type: {
          in: vault
            ? ["user.message", "bot.message.received", "handoff"]
            : ["user.message", "bot.message.received"],
        },
      },
      select: { type: true, payload: true },
    });
    for (const delivery of deliveries) {
      const payload = delivery.payload as { source?: string; authorId?: string } | null;
      if (
        delivery.type !== "user.message" ||
        (payload?.source !== "app" && payload?.source !== "card")
      )
        return false;
      if (vault && (payload.authorId ?? thread.userId) !== author.userId) return false;
    }
  }
  return true;
}
