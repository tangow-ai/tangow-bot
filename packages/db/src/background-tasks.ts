import type { BackgroundTask } from "@tangow/contracts";
import { ACTIVE_RUN_STATUSES, sanitizePreviewTitle } from "@tangow/core";
import type { Prisma } from "./client.js";
import { appendEventInTransaction } from "./event-append.js";

/** Name stored for a delegated call that arrives without one. */
export const UNNAMED_HELPER = "helper";

export const HELPER_NAME_MAX_LENGTH = 60;

/** More background tasks than this are still running; the event and the snapshot stop listing here. */
export const BACKGROUND_TASKS_MAX = 20;

/** The name the person sees for a background task, or null when the bot gave none. */
export function backgroundTaskLabel(helperName: string | null): string | null {
  return helperName === UNNAMED_HELPER
    ? null
    : sanitizePreviewTitle(helperName ?? "", HELPER_NAME_MAX_LENGTH) || null;
}

/** A thread's running background tasks, oldest first. */
export async function listBackgroundTasks(
  tx: Prisma.TransactionClient,
  threadId: string,
): Promise<BackgroundTask[]> {
  const rows = await tx.run.findMany({
    where: {
      threadId,
      trigger: "helper",
      status: { in: [...ACTIVE_RUN_STATUSES] },
      parentRunId: { not: null },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: BACKGROUND_TASKS_MAX,
    select: {
      id: true,
      createdAt: true,
      parentRunId: true,
      task: { select: { helperName: true, prompt: true } },
    },
  });
  return rows.map((row) => ({
    runId: row.id,
    // Unnamed, it reads as the start of its brief, as its Activity line does.
    label:
      backgroundTaskLabel(row.task.helperName) ??
      (sanitizePreviewTitle(row.task.prompt, HELPER_NAME_MAX_LENGTH) || null),
    createdAt: row.createdAt.toISOString(),
    parentRunId: row.parentRunId as string,
  }));
}

/**
 * Replaces the thread's `thread.background_tasks` event with the current list and returns its seq
 * for the caller to announce after commit. It writes nothing for a group, whose thread has several
 * people. Every change to a background task goes through here, so the lock on the thread orders
 * concurrent changes and the last event is the right one.
 */
export async function appendBackgroundTasksInTransaction(
  tx: Prisma.TransactionClient,
  threadId: string,
): Promise<number | null> {
  const [thread] = await tx.$queryRaw<
    Array<{
      spaceId: string;
      botId: string | null;
      memberBotId: string | null;
      groupId: string | null;
    }>
  >`SELECT "spaceId", "botId", "memberBotId", "groupId" FROM threads WHERE id = ${threadId} FOR UPDATE`;
  const botId = thread?.botId ?? thread?.memberBotId;
  if (!thread || thread.groupId || !botId) return null;
  const backgroundTasks = await listBackgroundTasks(tx, threadId);
  await tx.event.deleteMany({ where: { threadId, type: "thread.background_tasks" } });
  const event = await appendEventInTransaction(tx, {
    spaceId: thread.spaceId,
    threadId,
    botId,
    type: "thread.background_tasks",
    payload: { backgroundTasks },
  });
  return event.seq;
}
