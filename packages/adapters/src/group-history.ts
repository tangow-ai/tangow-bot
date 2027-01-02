import type { SessionEntry } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";

export const groupPeopleByJoin = {
  select: { userId: true, createdAt: true },
  orderBy: { createdAt: "asc" },
} as const;

export type GroupViewer = { userId: string; sharedSince?: Date };

/** Before the first other current member joined, a run could read private memory. */
export function groupViewer(
  people: { userId: string; createdAt: Date }[],
  userId: string,
): GroupViewer | null {
  if (!people.some((person) => person.userId === userId)) return null;
  const other = people.find((person) => person.userId !== userId);
  return { userId, sharedSince: other?.createdAt };
}

/** Helpers post to the thread in their own name, without an envelope run id. */
export function helperRunId(entry: SessionEntry) {
  if (entry.type === "helper.report" || entry.type === "helper.question")
    return entry.payload.helperId;
}

function contextRun(entry: SessionEntry) {
  switch (entry.type) {
    case "run.recap":
    case "tool.call":
    case "tool.result":
    case "subagent":
      return entry.runId;
    case "assistant.text":
      return entry.payload.blocks.some((block) => block.kind === "steps") ? entry.runId : undefined;
    default:
      return helperRunId(entry);
  }
}

/** What a person can bring from the group into a turn, including a quoted reply. */
export async function groupHistory(
  prisma: PrismaClient,
  viewer: GroupViewer | null | undefined,
  entries: SessionEntry[],
  externalAgentRunId: string | null = null,
): Promise<SessionEntry[]> {
  // Direct threads share conversation history, but each external request has its own helpers.
  const ownerRun = viewer === undefined ? helperRunId : contextRun;
  const ids = [...new Set(entries.flatMap((entry) => ownerRun(entry) ?? []))];
  if (viewer === undefined && !ids.length) return entries;
  const runs =
    viewer !== null && ids.length
      ? await prisma.run.findMany({
          where: {
            userId: viewer?.userId,
            externalAgentRunId,
            id: { in: ids },
            createdAt: viewer?.sharedSince && { gte: viewer.sharedSince },
          },
          select: { id: true },
        })
      : [];
  const own = new Set(runs.map((run) => run.id));
  return entries.flatMap((entry): SessionEntry[] => {
    const id = ownerRun(entry);
    if (id !== undefined && own.has(id)) return [entry];
    if (viewer === undefined || (entry.type !== "assistant.text" && entry.type !== "bot.text"))
      return id === undefined ? [entry] : [];
    const blocks = entry.payload.blocks.filter((block) => block.kind !== "steps");
    if (blocks.length === entry.payload.blocks.length) return [entry];
    return blocks.length ? [{ ...entry, payload: { ...entry.payload, blocks } }] : [];
  });
}
