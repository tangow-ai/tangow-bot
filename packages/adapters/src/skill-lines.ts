/** The server writes lines about completed changes after the reply, once per run across retries and recovery. */
import type { SessionLog } from "@tangow/adapter-kit";
import type { SessionId } from "@tangow/contracts";
import type { SkillSourceBlock } from "@tangow/core";
import { asSkillAvailability, runStartedByUser, userSkillKey } from "@tangow/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@tangow/db";
import { threadEventSeq } from "@tangow/db";
import { getLogger } from "@tangow/logging";

const FINISHED = ["completed", "failed", "cancelled"];
type SkillChange = SkillSourceBlock["change"];
/** Each skill write, folded onto what the run already did to that skill. */
const FOLD = new Map<string, (before?: SkillChange) => SkillChange>([
  ["skill_create", () => "learned"],
  ["skill_update", (before) => (before === "learned" ? "learned" : "updated")],
  ["skill_delete", () => "deleted"],
]);
const LINE_TOOLS = [...FOLD.keys(), "delete_home_widget"];
type RunLine = SkillSourceBlock | { kind: "home_widget.deleted"; title: string };
/** A run's writes have all landed by then, even those of a run cancelled mid-call. */
const SWEEP_GRACE_MS = 5 * 60 * 1000;
const SWEEP_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export type SkillLineDeps = {
  prisma: PrismaClient;
  events: Pick<ThreadEvents, "notify">;
  sessionLog: Pick<SessionLog<Prisma.TransactionClient>, "append">;
  /** Whether a run that said nothing still gets its lines, standing alone in a conversation. */
  lineOnlyMessages?: boolean;
};

/** One line per skill or widget, in the order the run first changed them. */
export async function effectLinesByRun(
  prisma: Pick<PrismaClient, "externalEffect">,
  runIds: string[],
): Promise<Map<string, RunLine[]>> {
  const effects = await prisma.externalEffect.findMany({
    where: { runId: { in: runIds }, kind: { in: LINE_TOOLS }, status: "completed" },
    orderBy: { createdAt: "asc" },
    select: { runId: true, kind: true, result: true },
  });
  const byRun = new Map<string, Map<string, RunLine>>();
  for (const { runId, kind, result } of effects) {
    if (!result || typeof result !== "object" || Array.isArray(result)) continue;
    const lines = byRun.get(runId) ?? new Map<string, RunLine>();
    byRun.set(runId, lines);
    if (kind === "delete_home_widget") {
      if (typeof result.id === "string" && typeof result.title === "string")
        lines.set(`widget:${result.id}`, { kind: "home_widget.deleted", title: result.title });
      continue;
    }
    const fold = FOLD.get(kind);
    const { name } = result;
    if (!fold || typeof name !== "string" || !name) continue;
    const skillId = userSkillKey(name);
    const previous = lines.get(skillId);
    lines.set(skillId, {
      kind: "skill_source",
      skillId,
      name,
      change: fold(previous?.kind === "skill_source" ? previous.change : undefined),
    });
  }
  return new Map([...byRun].map(([runId, lines]) => [runId, [...lines.values()]]));
}

/** The updated skills another bot reads, by the owner's access settings now. */
async function reachingOtherBots(
  tx: Prisma.TransactionClient,
  run: { spaceId: string; userId: string; botId: string },
  lines: RunLine[],
): Promise<SkillSourceBlock[]> {
  const updated = lines.filter(
    (line): line is SkillSourceBlock => line.kind === "skill_source" && line.change === "updated",
  );
  if (updated.length === 0) return [];
  const scope = {
    spaceId: run.spaceId,
    userId: run.userId,
    skillKey: { in: updated.map((line) => line.skillId) },
  };
  const settings = await tx.skillSetting.findMany({
    where: scope,
    select: { skillKey: true, availability: true },
  });
  const picked = await tx.botSkill.findMany({
    where: { ...scope, enabled: true, botId: { not: run.botId } },
    select: { skillKey: true },
  });
  const availability = new Map(settings.map((row) => [row.skillKey, row.availability]));
  const pickedKeys = new Set(picked.map((row) => row.skillKey));
  return updated.filter((line) => {
    const access = asSkillAvailability(availability.get(line.skillId));
    return access === "all" || (access === "selected" && pickedKeys.has(line.skillId));
  });
}

/**
 * Logs each change after what the run said. With
 * `lineOnlyMessages`, a run that said nothing gets its lines on their own, which marks nothing
 * unread: in its conversation when the user started the run, else in the bot's own conversation
 * and only for a skill other bots read. Without it the change shows nowhere. A cancelled run
 * writes its lines too.
 */
export async function writeSkillLines(deps: SkillLineDeps, runId: string): Promise<void> {
  const run = await deps.prisma.run.findUnique({
    where: { id: runId },
    select: {
      id: true,
      spaceId: true,
      userId: true,
      botId: true,
      threadId: true,
      sessionId: true,
      trigger: true,
      status: true,
      skillLinesAt: true,
      sourceMessage: { select: { type: true } },
    },
  });
  if (!run || !FINISHED.includes(run.status) || run.skillLinesAt) return;
  const all = (await effectLinesByRun(deps.prisma, [run.id])).get(run.id) ?? [];
  const startedByUser = runStartedByUser({
    trigger: run.trigger,
    sourceRole: run.sourceMessage && (run.sourceMessage.type === "user.message" ? "user" : "bot"),
  });
  const lineOnlyThread = !deps.lineOnlyMessages
    ? undefined
    : startedByUser
      ? { id: run.threadId, sessionId: run.sessionId }
      : // A member's thread with a shared bot keeps its own lines out of the owner's thread.
        ((await deps.prisma.thread.findFirst({
          where: { id: run.threadId, memberBotId: { not: null } },
          select: { id: true, sessionId: true },
        })) ??
        (await deps.prisma.thread.findUnique({
          where: { botId: run.botId },
          select: { id: true, sessionId: true },
        })));
  const logLines = async (tx: Prisma.TransactionClient, sessionId: string, lines: RunLine[]) => {
    for (const line of lines) {
      const source = { sessionId: sessionId as SessionId, botId: run.botId, runId: run.id };
      await deps.sessionLog.append(
        tx,
        line.kind === "home_widget.deleted"
          ? { ...source, type: line.kind, payload: { title: line.title } }
          : {
              ...source,
              type: "skill.learnt",
              payload: { skillId: line.skillId, name: line.name, change: line.change },
            },
      );
    }
  };
  const written = await deps.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    for (const threadId of new Set([run.threadId, lineOnlyThread?.id])) {
      if (threadId) await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    }
    const claimed = await tx.run.updateMany({
      where: { id: run.id, skillLinesAt: null },
      data: { skillLinesAt: new Date() },
    });
    if (claimed.count === 0 || all.length === 0) return null;
    const said = await tx.sessionEntry.findFirst({
      where: { runId: run.id, type: "assistant.text" },
      select: { id: true },
    });
    if (said) {
      await logLines(tx, run.sessionId, all);
      return { threadId: run.threadId, seq: await threadEventSeq(tx, run.threadId) };
    }
    if (!lineOnlyThread) return null;
    const lines = startedByUser ? all : await reachingOtherBots(tx, run, all);
    if (lines.length === 0) return null;
    await logLines(
      tx,
      lineOnlyThread.id === run.threadId ? run.sessionId : lineOnlyThread.sessionId,
      lines,
    );
    return { threadId: lineOnlyThread.id, seq: await threadEventSeq(tx, lineOnlyThread.id) };
  });
  if (written) {
    await deps.events.notify(written.threadId, written.seq).catch((error) => {
      getLogger().error("skill line realtime notification", error);
    });
  }
}

/**
 * Adds the lines of a run that ended over five minutes ago without them: a worker killed between
 * the write and the end of its run, a resumed run whose last attempt saved nothing. Only runs that
 * called a tool that leaves a line and have no lines yet are read.
 */
export async function sweepSkillLines(deps: SkillLineDeps, now = new Date()): Promise<void> {
  const runs = await deps.prisma.run.findMany({
    where: {
      status: { in: FINISHED },
      updatedAt: {
        gte: new Date(now.getTime() - SWEEP_LOOKBACK_MS),
        lte: new Date(now.getTime() - SWEEP_GRACE_MS),
      },
      skillLinesAt: null,
      effects: { some: { kind: { in: LINE_TOOLS } } },
    },
    select: { id: true },
  });
  for (const { id } of runs) {
    await writeSkillLines(deps, id).catch((error) => getLogger().error("skill line sweep", error));
  }
}

/** The sweep as the job reconciler runs it: at most once every five minutes. */
export function createSkillLineSweep(
  deps: SkillLineDeps,
  options: { intervalMs?: number; now?: () => Date } = {},
): () => Promise<void> {
  let lastRun = 0;
  return async () => {
    const now = options.now?.() ?? new Date();
    if (now.getTime() - lastRun < (options.intervalMs ?? SWEEP_INTERVAL_MS)) return;
    lastRun = now.getTime();
    await sweepSkillLines(deps, now);
  };
}
