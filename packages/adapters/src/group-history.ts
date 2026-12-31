import type { SessionEntry } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";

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
  userId: string,
  entries: SessionEntry[],
): Promise<SessionEntry[]> {
  const ids = [...new Set(entries.flatMap((entry) => contextRun(entry) ?? []))];
  const runs = ids.length
    ? await prisma.run.findMany({ where: { userId, id: { in: ids } }, select: { id: true } })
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
