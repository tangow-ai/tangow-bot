import type { ConnectorRoute, ConnectorTool } from "@tangow/adapter-kit";
import { FactualRunRecapSchema } from "@tangow/contracts";
import type { OutboundCall, PreviousWake, WakeActivity, WakeKind } from "@tangow/core";
import {
  buildWakePrompt,
  clipText,
  connectorToolEffect,
  FIXED_WAKE_KINDS,
  FOLLOWUP_WAKE,
  isValidTimezone,
  parseRunAt,
  unattendedToolWrites,
} from "@tangow/core";
import type { Prisma, PrismaClient } from "@tangow/db";
import {
  blocksOf,
  createThreadMessageInTransaction,
  ENTRY_ON_CHAIN,
  personMessage,
  personSpaces,
} from "@tangow/db";
import { localIso } from "./current-time.js";
import { isCatalogLookup } from "./lazy-tool-catalog.js";
import type { ScheduleToolDeps } from "./schedule-tools.js";
import { createScheduleFromTool } from "./schedule-tools.js";
import type { ToolEffect } from "./tool-approval-classification.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Bound the runs read for each of <previous_wakes> and <activity> independently. */
const WAKE_RUN_LIMIT = 40;
const WAKE_ME_AT_DAILY_LIMIT = 5;
const WAKE_ME_AT_MAX_AHEAD_MS = 7 * DAY_MS;
const WAKE_REASON_MAX_LENGTH = 500;

/** Written once in the primary bot's thread when a wake is skipped for want of a model. */
export const WAKE_SKIPPED_NOTE = "Check-ins are paused until a model is connected in Settings.";

const notWake: Prisma.RunWhereInput = {
  OR: [{ routineId: null }, { routine: { is: { internal: null } } }],
};

function languageName(locale: string | null): string {
  if (!locale) return "English";
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? "English";
  } catch {
    return "English";
  }
}

const textOf = (entry: { payload: Prisma.JsonValue }) =>
  blocksOf(entry)
    .flatMap((block) => (block.kind === "text" ? [block.text] : []))
    .join("")
    .trim();

/**
 * The message a wake runs on: its moment's prompt and the shared rules, then what the primary bot
 * told the person over the last day (two weeks for mornings), what their own bots reported across
 * spaces since the last fixed wake, and for a check the note the bot left itself.
 */
export async function assembleWakePrompt(
  prisma: PrismaClient,
  routine: { userId: string; botId: string; internal: WakeKind; prompt: string; createdAt: Date },
  now: Date,
): Promise<string> {
  const { userId } = routine;
  const [user, fixed, spaces] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, timezone: true, locale: true },
    }),
    prisma.routine.findMany({
      where: { userId, internal: { in: [...FIXED_WAKE_KINDS] } },
      select: { lastRunAt: true },
    }),
    personSpaces(prisma, userId),
  ]);
  const timezone = user?.timezone && isValidTimezone(user.timezone) ? user.timezone : "UTC";
  const at = (date: Date) => localIso(date, timezone);
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const wakeSince = routine.internal === "morning" ? new Date(now.getTime() - 14 * DAY_MS) : dayAgo;
  const lastFixed = Math.max(...fixed.map((row) => row.lastRunAt?.getTime() ?? 0));
  const since = new Date(Math.max(lastFixed, dayAgo.getTime()));
  const spaceLabel = new Map(
    spaces.map((space) => [
      space.id,
      space.personal ? "Personal" : `${space.organizationName} / ${space.name}`,
    ]),
  );

  const [written, wakeRuns, activityRuns] = await Promise.all([
    // A wake reads no conversation, so it is shown a little of what they last wrote.
    prisma.$queryRaw<{ payload: Prisma.JsonValue }[]>`
      SELECT e.payload FROM session_entries e JOIN threads t ON t."sessionId" = e."sessionId"
      WHERE t."botId" = ${routine.botId} AND ${personMessage} AND ${ENTRY_ON_CHAIN}
      ORDER BY e.seq DESC LIMIT 20`,
    prisma.run.findMany({
      where: {
        userId,
        createdAt: { gte: wakeSince },
        routine: { is: { internal: { not: null } } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: WAKE_RUN_LIMIT,
      select: { id: true, routine: { select: { internal: true } } },
    }),
    prisma.run.findMany({
      where: {
        AND: [
          {
            userId,
            spaceId: { in: [...spaceLabel.keys()] },
            // Only the person's own bots: never what a teammate's bot did in a shared space.
            bot: { userId },
            parentRunId: null,
            completedAt: { gte: since },
          },
          notWake,
        ],
      },
      orderBy: { completedAt: "desc" },
      take: WAKE_RUN_LIMIT,
      select: {
        id: true,
        spaceId: true,
        bot: { select: { name: true } },
        routine: { select: { name: true } },
      },
    }),
  ]);
  const [wakeEntries, activityEntries] = await Promise.all([
    // Clears and rewinds cut the thread. A wake's text can live in a child session,
    // in which case its routine.started entry is what anchors it in the thread.
    prisma.$queryRaw<{ runId: string; payload: Prisma.JsonValue; createdAt: Date }[]>`
      SELECT m."runId", m.payload, m."createdAt" FROM session_entries m
      WHERE m."runId" = ANY(${wakeRuns.map((run) => run.id)}::text[])
        AND m.type = 'assistant.text' AND EXISTS (
          SELECT 1 FROM session_entries e JOIN threads t ON t."sessionId" = e."sessionId"
          WHERE e."runId" = m."runId" AND (e.type = 'routine.started' OR e.id = m.id)
            AND ${ENTRY_ON_CHAIN}
        )
      ORDER BY m."createdAt", m.seq`,
    prisma.sessionEntry.findMany({
      where: {
        runId: { in: activityRuns.map((run) => run.id) },
        type: { in: ["run.recap", "routine.finished"] },
      },
      orderBy: { createdAt: "asc" },
      select: { runId: true, type: true, payload: true },
    }),
  ]);

  const wakeKind = new Map(wakeRuns.map((run) => [run.id, run.routine?.internal ?? ""]));
  const previousWakes: PreviousWake[] = wakeEntries.flatMap((entry) => {
    const text = textOf(entry);
    return text ? [{ kind: wakeKind.get(entry.runId) ?? "", at: at(entry.createdAt), text }] : [];
  });
  const runById = new Map(activityRuns.map((run) => [run.id, run]));
  const activity: WakeActivity[] = activityEntries.flatMap((entry): WakeActivity[] => {
    const run = runById.get(entry.runId!);
    if (!run) return [];
    const space = spaceLabel.get(run.spaceId) ?? "";
    const payload = entry.payload as Record<string, unknown>;
    if (entry.type === "routine.finished") {
      const result = typeof payload.result === "string" ? payload.result.trim() : "";
      if (payload.status !== "completed" || !result) return [];
      return [{ kind: "routine", name: run.routine?.name ?? "", bot: run.bot.name, space, result }];
    }
    const recap = FactualRunRecapSchema.safeParse(payload.recap);
    if (!recap.success || recap.data.state !== "available") return [];
    const { results = [], decisions = [], limits = [] } = recap.data.facts;
    return [{ kind: "recap", bot: run.bot.name, space, results, decisions, limits }];
  });

  return buildWakePrompt({
    kind: routine.internal,
    name: user?.name?.trim().split(/\s+/)[0] || "the user",
    language: languageName(user?.locale ?? null),
    // A link or an emoji says nothing about their language.
    recentMessages: written
      .map((entry) =>
        textOf(entry)
          .replace(/https?:\/\/\S+/g, "")
          .trim(),
      )
      .filter((text) => /\p{L}/u.test(text))
      .slice(0, 5)
      .map((text) => clipText(text, 160)),
    previousWakes,
    activitySince: at(since),
    activity,
    ...(routine.internal === FOLLOWUP_WAKE
      ? { reason: { text: routine.prompt, scheduledAt: at(routine.createdAt) } }
      : {}),
  });
}

/**
 * Tells the person once that their wakes are skipped: no note while one already stands since the
 * primary bot's last finished run, so a day without a model leaves one note, not three.
 */
export async function noteSkippedWake(
  tx: Prisma.TransactionClient,
  bot: { id: string; thread: { id: string; sessionId: string } },
): Promise<boolean> {
  // Two wakes skipped at once, say after downtime, take turns here: the second sees the first note.
  await tx.$queryRaw`SELECT id FROM threads WHERE id = ${bot.thread.id} FOR UPDATE`;
  const lastRun = await tx.run.findFirst({
    where: { botId: bot.id, completedAt: { not: null } },
    orderBy: { completedAt: "desc" },
    select: { completedAt: true },
  });
  const standing = await tx.sessionEntry.count({
    where: {
      sessionId: bot.thread.sessionId,
      type: "system.note",
      payload: { path: ["text"], equals: WAKE_SKIPPED_NOTE },
      ...(lastRun?.completedAt ? { createdAt: { gt: lastRun.completedAt } } : {}),
    },
  });
  if (standing > 0) return false;
  await createThreadMessageInTransaction(tx, {
    threadId: bot.thread.id,
    role: "system",
    blocks: [{ kind: "meta", text: WAKE_SKIPPED_NOTE }],
  });
  return true;
}

/** Tools a wake is never offered: it neither waits on the person nor hands work to a helper. */
export const WAKE_HIDDEN_TOOLS: ReadonlySet<string> = new Set([
  "ask_user",
  "request_takeover",
  "run_subagent",
  "helper_status",
  "helper_message",
  "helper_stop",
  "message_bot",
]);

export const WAKE_DELEGATION_REFUSAL =
  "You cannot hand work to another bot or a helper during a wake. Suggest it to the user in your message instead.";
export const WAKE_PAUSE_REFUSAL =
  "A wake cannot wait on the user. Ask in your message instead, then end.";
export const WAKE_NO_DRAFT_REFUSAL =
  "This message could not be shown as a draft, so nothing can be sent during this wake. Mention it in your message instead.";

/**
 * Why a tool call is refused during a wake, if it is: reads run freely and wake_me_at schedules
 * the bot's own checks. One send can open a draft card after message_user supplied its introduction.
 * Nothing else may write, delegate or send.
 */
export function wakeToolRefusal(input: {
  name: string;
  /** The call may change something. */
  writes: boolean;
  outbound: OutboundCall;
  draftAlreadyPrepared: boolean;
  /** The model supplied a message with message_user in this attempt. */
  messageWritten: boolean;
}): string | undefined {
  if (input.name === "wake_me_at") return undefined;
  // Another bot or a helper would act under rules of its own, past what a wake may do.
  if (WAKE_HIDDEN_TOOLS.has(input.name)) return WAKE_DELEGATION_REFUSAL;
  if (input.outbound.kind === "message") {
    if (input.draftAlreadyPrepared) {
      return "You already prepared a draft during this wake. End with no reply.";
    }
    return input.messageWritten
      ? undefined
      : "Call message_user with your whole message first, then call this send again.";
  }
  if (input.outbound.kind !== "none") {
    return "This app has no draft card, so nothing can be sent from it during a wake. Mention it in your message instead.";
  }
  if (input.writes) {
    return `${input.name} changes something, and a wake only reads. Propose it in your message instead.`;
  }
  return undefined;
}

/**
 * Whether a tool call may change something. A catalog's search and load only read. A tool marked
 * as writing is taken at its word, and for a person's app reached by their primary bot, a call
 * neither the app nor its classification calls a read counts as a write.
 */
export function toolCallWrites(input: {
  name: string;
  route: ConnectorRoute | undefined;
  localTool: { readOnly?: boolean } | undefined;
  /** The tool the call reaches through a connector, a catalog's resolved, else undefined. */
  connectorTool: Pick<ConnectorTool, "readOnly"> | undefined;
  viaConnector: boolean;
  personApp: boolean;
  effect: ToolEffect | undefined;
}): boolean {
  if (isCatalogLookup(input.route)) return false;
  if (!input.viaConnector) return unattendedToolWrites(input.name, false, input.localTool);
  return (
    connectorToolEffect(
      { name: input.name, readOnly: input.connectorTool?.readOnly, personApp: input.personApp },
      input.effect ?? "unavailable",
    ).effect === "consequential"
  );
}

/** A check the primary bot schedules for itself, always in its own thread. */
export async function wakeMeAt(
  deps: ScheduleToolDeps,
  input: {
    userId: string;
    bot: { id: string; spaceId: string; threadId: string };
    at: unknown;
    reason: unknown;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { error: "reason is required." };
  if (reason.length > WAKE_REASON_MAX_LENGTH) {
    return { error: `reason must be at most ${WAKE_REASON_MAX_LENGTH} characters.` };
  }
  const user = await deps.prisma.user.findUnique({
    where: { id: input.userId },
    select: { timezone: true },
  });
  const timezone = user?.timezone && isValidTimezone(user.timezone) ? user.timezone : "UTC";
  const at = typeof input.at === "string" ? parseRunAt(input.at, timezone) : null;
  if (!at) return { error: "at must be an ISO datetime." };
  if (at.getTime() <= now.getTime()) return { error: "at must be in the future." };
  if (at.getTime() > now.getTime() + WAKE_ME_AT_MAX_AHEAD_MS) {
    return { error: "at must be within 7 days." };
  }
  const recent = await deps.prisma.routine.count({
    where: {
      userId: input.userId,
      internal: FOLLOWUP_WAKE,
      createdAt: { gte: new Date(now.getTime() - DAY_MS) },
    },
  });
  if (recent >= WAKE_ME_AT_DAILY_LIMIT) {
    return {
      error: `You already scheduled ${WAKE_ME_AT_DAILY_LIMIT} checks in the last 24 hours. Raise this in your message instead.`,
    };
  }
  const created = await createScheduleFromTool(deps, {
    spaceId: input.bot.spaceId,
    botId: input.bot.id,
    userId: input.userId,
    threadId: input.bot.threadId,
    name: FOLLOWUP_WAKE,
    prompt: reason,
    timezone,
    internal: FOLLOWUP_WAKE,
    // The reason can quote an email read during a wake: its runs may never save skills.
    untrustedPrompt: true,
    schedule: { runAt: at.toISOString() },
  });
  if ("error" in created) return created;
  return { ok: true as const, at: localIso(at, timezone) };
}
