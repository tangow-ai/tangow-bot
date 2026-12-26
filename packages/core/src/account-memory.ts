import type { AccountMemoryGroup, MemoryDocument, MemoryRecord } from "@tangow/contracts";

export function memoryGroupLines({ records, documents }: AccountMemoryGroup, expanded: boolean) {
  const lines = [...records, ...documents];
  return { visible: expanded ? lines : lines.slice(0, 3), count: lines.length };
}

/** Before account reads, the only personal notes available are global or in the selected space. */
export function legacyMemoryGroups(
  space: { id: string; name: string },
  records: MemoryRecord[],
  documents: MemoryDocument[],
): AccountMemoryGroup[] {
  const notes = documents.filter((doc) => doc.scope === "user" && !doc.botId && doc.content.trim());
  return [
    {
      spaceId: null,
      spaceName: null,
      records: records.filter((row) => row.scope === "user"),
      documents: notes.filter((doc) => doc.path === "About you.md"),
    },
    {
      spaceId: space.id,
      spaceName: space.name,
      records: records.filter((row) => row.scope === "space"),
      documents: notes.filter((doc) => doc.path !== "About you.md"),
    },
  ].filter((group) => group.spaceId === null || group.records.length || group.documents.length);
}
