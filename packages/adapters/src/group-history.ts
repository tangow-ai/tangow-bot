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
function contextRun(entry: SessionEntry) {
  switch (entry.type) {
    case "helper.report":
    case "helper.question":
      return entry.payload.helperId;
    case "run.recap":
    case "tool.call":
    case "tool.result":
    case "subagent":
      return entry.runId;
    case "assistant.text":
      return entry.payload.blocks.some((block) => block.kind === "steps") ? entry.runId : undefined;
  }
}

/** What a person can bring from the group into a turn, including a quoted reply. */
export async function groupHistory(
  prisma: PrismaClient,
  viewer: GroupViewer | null | undefined,
  entries: SessionEntry[],
): Promise<SessionEntry[]> {
  // No group in a direct conversation. A missing membership in a group permits only public text.
  if (viewer === undefined) return entries;
  const ids = [...new Set(entries.flatMap((entry) => contextRun(entry) ?? []))];
  const runs =
    viewer && ids.length
      ? await prisma.run.findMany({
          where: {
            userId: viewer.userId,
            id: { in: ids },
            createdAt: viewer.sharedSince && { gte: viewer.sharedSince },
          },
          select: { id: true },
        })
      : [];
  const own = new Set(runs.map((run) => run.id));
  return entries.flatMap((entry): SessionEntry[] => {
    const id = contextRun(entry);
    if (id !== undefined && own.has(id)) return [entry];
    if (entry.type !== "assistant.text" && entry.type !== "bot.text")
      return id === undefined ? [entry] : [];
    const blocks = entry.payload.blocks.filter((block) => block.kind !== "steps");
    if (blocks.length === entry.payload.blocks.length) return [entry];
    return blocks.length ? [{ ...entry, payload: { ...entry.payload, blocks } }] : [];
  });
}
