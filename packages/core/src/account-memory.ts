import type {
  AccountMemoryGroup,
  MemoryDocument,
  MemoryRecord,
  SaveMemory,
} from "@tangow/contracts";

/** Older servers can ignore groupId and return personal records. Never display them here. */
export function channelMemoryGroup(records: MemoryRecord[]): AccountMemoryGroup {
  return {
    spaceId: null,
    spaceName: null,
    records: records.filter((row) => row.scope === "group"),
    documents: [],
  };
}

export function memorySaveInput(
  text: string,
  id?: string,
  groupId?: string,
  spaceId?: string | null,
): SaveMemory {
  if (groupId) return { groupId, id, text };
  return id ? { id, text } : { spaceId: spaceId ?? null, text };
}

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
