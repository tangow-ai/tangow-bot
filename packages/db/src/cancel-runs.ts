import type { JobPublisher } from "@tangow/adapter-kit";
import { runJobKey } from "@tangow/adapter-kit";
import { ACTIVE_RUN_STATUSES } from "@tangow/core";
import { appendBackgroundTasksInTransaction } from "./background-tasks.js";
import type { PrismaClient } from "./client.js";
import { Prisma } from "./client.js";
import type { ThreadEvents } from "./events.js";
import { appendRunFinishedInTransaction } from "./sessions.js";

/** After locking the threads, hold the root until this successor commits or stop_work wins. */
export async function canContinueExternalAgentRun(
  tx: Prisma.TransactionClient,
  rootId: string | null | undefined,
): Promise<boolean> {
  if (!rootId) return true;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM runs WHERE id = ${rootId} AND "externalAgentStoppedAt" IS NULL FOR SHARE`;
  return rows.length > 0;
}

/**
 * Close the logs of runs about to be cancelled. It goes before the status flips: the log takes no
 * entry for a cancelled run. The runs' threads lock first, in id order, so two cancels that share
 * threads cannot deadlock.
 */
export async function logCancelledRunsInTransaction(
  tx: Prisma.TransactionClient,
  runIds: readonly string[],
  by?: string,
): Promise<void> {
  if (runIds.length === 0) return;
  await tx.$queryRaw`
    SELECT id FROM threads WHERE id IN (SELECT "threadId" FROM runs WHERE id IN (${Prisma.join(runIds)}))
    ORDER BY id FOR UPDATE`;
  for (const runId of runIds) {
    await appendRunFinishedInTransaction(tx, runId, { status: "cancelled", by });
  }
}

/** A thread whose background tasks changed, and the seq of the event that says so. */
export interface BackgroundTasksChange {
  threadId: string;
  seq: number;
}

/** Wakes each changed thread's watchers once the change has committed. */
export async function notifyBackgroundTasks(
  events: Pick<ThreadEvents, "notify">,
  changes: readonly BackgroundTasksChange[],
): Promise<void> {
  await Promise.all(changes.map((change) => events.notify(change.threadId, change.seq)));
}

/**
 * The caller selects authorized runs and owns the surrounding transaction and cleanup. Their sync
 * helpers run inside their attempts, so they are cancelled with them. A cancelled background task
 * changes its thread's list: the returned events are for the caller to announce after commit, when
 * the thread has watchers.
 */
export async function cancelRunsInTransaction(
  tx: Prisma.TransactionClient,
  parents: ReadonlyArray<{ id: string; taskId: string }>,
  cancelledAt: Date,
  by?: string,
): Promise<BackgroundTasksChange[]> {
  if (parents.length === 0) return [];
  const parentIds = parents.map((run) => run.id);
  const helpers = await tx.run.findMany({
    where: {
      parentRunId: { in: parentIds },
      id: { notIn: parentIds },
      trigger: "subagent",
      status: { in: [...ACTIVE_RUN_STATUSES] },
    },
    select: { id: true, taskId: true },
  });
  const runs = [...parents, ...helpers];
  const runIds = runs.map((run) => run.id);
  await logCancelledRunsInTransaction(tx, runIds, by);
  await tx.run.updateMany({
    where: { id: { in: runIds }, status: { in: [...ACTIVE_RUN_STATUSES] } },
    data: {
      status: "cancelled",
      completedAt: cancelledAt,
      leaseOwner: null,
      leaseExpiresAt: null,
    },
  });
  await tx.attempt.updateMany({
    where: { runId: { in: runIds }, status: { in: ["setting_up", "running"] } },
    data: { status: "cancelled", finishedAt: cancelledAt },
  });
  await tx.task.updateMany({
    where: { id: { in: runs.map((run) => run.taskId) } },
    data: { status: "cancelled" },
  });
  // Only the passed runs can be background tasks: the cascade takes sync helpers alone.
  const backgroundThreads = await tx.run.findMany({
    where: { id: { in: parentIds }, trigger: "helper" },
    select: { threadId: true },
    distinct: ["threadId"],
    orderBy: { threadId: "asc" },
  });
  const changes: BackgroundTasksChange[] = [];
  for (const { threadId } of backgroundThreads) {
    const seq = await appendBackgroundTasksInTransaction(tx, threadId);
    if (seq !== null) changes.push({ threadId, seq });
  }
  return changes;
}

/**
 * Cancels the active background helpers of one thread that match `where`, with their sync
 * helpers, and returns the ids stopped. The thread locks first, as every stop does. A helper's
 * guest stops at its next lease renewal; a queued one never starts. The thread's watchers learn
 * the new list once the stop has committed.
 */
export async function cancelHelperRuns(
  prisma: PrismaClient,
  scope: { threadId: string; where: Prisma.RunWhereInput },
  jobs: JobPublisher,
  events: Pick<ThreadEvents, "notify">,
): Promise<string[]> {
  const { stopped, changes } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${scope.threadId} FOR UPDATE`;
    const helpers = await tx.run.findMany({
      where: {
        AND: [
          scope.where,
          { threadId: scope.threadId, trigger: "helper", status: { in: [...ACTIVE_RUN_STATUSES] } },
        ],
      },
      select: { id: true, taskId: true },
    });
    const changes = await cancelRunsInTransaction(tx, helpers, new Date());
    return { stopped: helpers.map((helper) => helper.id), changes };
  });
  await notifyBackgroundTasks(events, changes);
  await Promise.all(stopped.map((id) => jobs.cancel(runJobKey(id)).catch(() => undefined)));
  return stopped;
}
