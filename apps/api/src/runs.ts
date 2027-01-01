import type { JobPublisher } from "@tangow/adapter-kit";
import type { Actor, Routine, RunActivityRow, SessionEntry } from "@tangow/contracts";
import {
  ACTIVE_RUN_STATUSES,
  classifyRunFailure,
  isTerminal,
  notificationsEnabled,
} from "@tangow/core";
import type { PrismaClient, ThreadEvents } from "@tangow/db";
import {
  backgroundTaskLabel,
  cancelHelperRuns,
  groupMembershipFilter,
  Prisma,
  sessionEntryFromRow,
  sharedWithFilter,
} from "@tangow/db";

import { webhookEventTitle } from "./webhook-inbound.js";

const RECENT_LIMIT = 20;
export const TERMINAL_STATUSES = ["completed", "failed", "cancelled"] as const;

function promptSnippet(prompt: string, max = 120): string {
  const oneLine = prompt.replace(/\s+/g, " ").trim();
  if (oneLine.length <= max) return oneLine;
  return `${oneLine.slice(0, max - 1)}…`;
}

export function activityPromptSnippet(
  input: {
    trigger: string;
    prompt: string;
    source?: SessionEntry | null;
    externalConversation?: { displayName: string | null } | null;
  },
  max = 120,
): string {
  if (input.source?.type === "user.message" && input.source.payload.source === "channel") {
    // A delivery queued behind a busy bot resumes as a follow-up.
    const first = input.source.payload.blocks.find((block) => block.kind === "text");
    if (input.source.payload.agent && first) return promptSnippet(first.text, max);
    const event = first && webhookEventTitle(first.text);
    if (event) return promptSnippet(event, max);
  }
  if (input.trigger === "helper") return promptSnippet(input.prompt, max);
  if (input.externalConversation)
    return promptSnippet(input.externalConversation.displayName ?? "", max);
  if (input.trigger === "spawn") return promptSnippet(input.prompt, max);
  if (input.trigger === "follow_up" && input.source?.type === "handoff")
    return promptSnippet(input.source.payload.text, max);
  if (input.trigger === "skill") {
    return promptSnippet(/^Run taught skill: (.+)/.exec(input.prompt)?.[1] ?? "", max);
  }
  if (input.trigger !== "bot_message") {
    if (input.source?.type !== "user.message") return "";
    const { blocks } = input.source.payload;
    const channel = blocks.find((block) => block.kind === "channel_message");
    if (channel) return promptSnippet(`${channel.fromLabel}: ${channel.text}`, max);
    const text = blocks
      .flatMap((block) => (block.kind === "text" ? [block.text] : []))
      .join(" ")
      .trim()
      // The composer appends this paragraph for connectors still awaiting authorization.
      .replace(/(?:^|\n\n)Use these connectors if relevant: [^\n]+\.$/, "");
    return promptSnippet(text || blocks.find((block) => block.kind === "file")?.name || "", max);
  }
  const message = input.source?.type === "bot.message.received" ? input.source.payload : undefined;
  if (!message) return "";
  const name = message.from.name.trim() || "Another agent";
  const label =
    message.intent === "result" || message.intent === "status" || message.intent === "fyi"
      ? `Update from ${name}`
      : `${name} asked`;
  return promptSnippet(message.text.trim() ? `${label}: ${message.text}` : label, max);
}

export const RUN_INCLUDE = {
  bot: { select: { name: true, archivedAt: true, notifyOnFinish: true } },
  task: { select: { prompt: true, helperName: true } },
  routine: { select: { name: true } },
  sourceMessage: true,
  thread: {
    select: {
      externalConversation: { select: { displayName: true } },
      groupId: true,
      // Who silenced the group, to tell whether the run's own person did.
      group: {
        select: { name: true, people: { where: { muted: true }, select: { userId: true } } },
      },
    },
  },
} satisfies Prisma.RunInclude;

type RunRow = Prisma.RunGetPayload<{ include: typeof RUN_INCLUDE }>;

export function mapRun(row: RunRow): RunActivityRow {
  const status = row.status as RunActivityRow["status"];
  return {
    runId: row.id,
    botId: row.botId,
    botName: row.bot.name,
    groupId: row.thread.groupId,
    groupName: row.thread.group?.name ?? null,
    threadId: row.threadId,
    status,
    trigger: row.trigger as RunActivityRow["trigger"],
    notificationsEnabled: notificationsEnabled({
      groupId: row.thread.groupId,
      notifyOnFinish: row.bot.notifyOnFinish,
      muted: row.thread.group?.people.some((person) => person.userId === row.userId) ?? false,
    }),
    promptSnippet: activityPromptSnippet({
      externalConversation: row.thread.externalConversation,
      trigger: row.trigger,
      prompt: row.task.prompt,
      source: row.sourceMessage && sessionEntryFromRow(row.sourceMessage),
    }),
    helperName: backgroundTaskLabel(row.task.helperName),
    createdAt: row.createdAt.toISOString(),
    updatedAt: (isTerminal(status) && row.completedAt
      ? row.completedAt
      : row.updatedAt
    ).toISOString(),
    routineId: row.routineId,
    routineName: row.routine?.name ?? null,
    sourceMessageId: row.thread.externalConversation ? null : row.sourceMessageId,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    failureKind: classifyRunFailure(status, row.error),
  };
}

/**
 * The actor's runs they may still see: on their own bots, in their own thread with a bot still
 * shared with them, or in a group they are still in. Once a bot is unshared, the member's thread is
 * hidden and so are its runs.
 */
export function visibleRuns(actor: Actor): Prisma.RunWhereInput {
  return {
    spaceId: actor.spaceId,
    userId: actor.userId,
    OR: [
      { bot: { userId: actor.userId } },
      { thread: { memberBot: sharedWithFilter(actor.userId, actor.spaceId) } },
      { thread: { group: groupMembershipFilter(actor.userId) } },
    ],
  };
}

/**
 * Stops one of the actor's background tasks. Anything else (not theirs, not a background task, not
 * running any more, unknown) gets the same `false`, so the answer reveals nothing about the id.
 */
export async function stopBackgroundTask(
  deps: { prisma: PrismaClient; jobs: JobPublisher; events: Pick<ThreadEvents, "notify"> },
  actor: Actor,
  runId: string,
): Promise<{ ok: true; stopped: boolean }> {
  const where: Prisma.RunWhereInput = { id: runId, ...visibleRuns(actor), trigger: "helper" };
  const run = await deps.prisma.run.findFirst({ where, select: { threadId: true } });
  if (!run) return { ok: true, stopped: false };
  const stopped = await cancelHelperRuns(
    deps.prisma,
    { threadId: run.threadId, where },
    deps.jobs,
    deps.events,
  );
  return { ok: true, stopped: stopped.length > 0 };
}

export async function listSpaceRuns(
  prisma: PrismaClient,
  actor: Actor,
  filter: "active" | "recent",
): Promise<RunActivityRow[]> {
  const rows = await prisma.run.findMany({
    where: {
      ...visibleRuns(actor),
      bot: { archivedAt: null },
      ...(filter === "active"
        ? { status: { in: [...ACTIVE_RUN_STATUSES] } }
        : { status: { in: [...TERMINAL_STATUSES] } }),
    },
    include: RUN_INCLUDE,
    orderBy:
      filter === "active"
        ? [{ updatedAt: "desc" }, { id: "desc" }]
        : [{ completedAt: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    take: filter === "recent" ? RECENT_LIMIT : undefined,
  });
  return rows.map(mapRun);
}

export type RoutineLastRun = Pick<Routine, "lastRunStatus" | "lastRunFailureKind">;

export const NO_LAST_RUN: RoutineLastRun = { lastRunStatus: null, lastRunFailureKind: null };

const ROUTINE_RUN_STATUS = {
  completed: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
} as const;

/** How each routine's most recent finished run ended, in one query. Routines never run are absent. */
export async function lastRunsByRoutine(
  prisma: PrismaClient,
  spaceId: string,
  routineIds: readonly string[],
): Promise<Map<string, RoutineLastRun>> {
  const lastRuns = new Map<string, RoutineLastRun>();
  if (routineIds.length === 0) return lastRuns;
  // One backward scan of runs(routineId, completedAt) per routine, however long its history.
  const rows = await prisma.$queryRaw<
    Array<{ routineId: string; status: (typeof TERMINAL_STATUSES)[number]; error: string | null }>
  >(Prisma.sql`
    SELECT ids."routineId", last.status, last.error
    FROM unnest(ARRAY[${Prisma.join(routineIds)}]::text[]) AS ids("routineId")
    CROSS JOIN LATERAL (
      SELECT r.status, r.error
      FROM runs r
      WHERE r."routineId" = ids."routineId"
        AND r."spaceId" = ${spaceId}
        AND r."completedAt" IS NOT NULL
        AND r.status IN (${Prisma.join(TERMINAL_STATUSES)})
      ORDER BY r."completedAt" DESC, r.id DESC
      LIMIT 1
    ) last
  `);
  for (const row of rows) {
    lastRuns.set(row.routineId, {
      lastRunStatus: ROUTINE_RUN_STATUS[row.status],
      lastRunFailureKind: classifyRunFailure(row.status, row.error),
    });
  }
  return lastRuns;
}
