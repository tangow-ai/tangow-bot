import type { AccountMemoryGroup, MemoryDocument, MemoryRecord } from "@tangow/contracts";
import { legacyMemoryGroups } from "@tangow/core";
import type { MobileSpaceNavigation } from "./api";
import { MissingRpcRoute, rpc } from "./api";

const pendingDeletes = new Set<Promise<unknown>>();

export async function deleteAccountMemory(id: string) {
  const request = rpc("memory/delete", { id, account: true });
  pendingDeletes.add(request);
  try {
    await request;
  } finally {
    pendingDeletes.delete(request);
  }
}

export async function accountMemory() {
  // Back can refocus the list before the detail screen's delete has settled.
  if (pendingDeletes.size) await Promise.allSettled(pendingDeletes);
  try {
    return await rpc<AccountMemoryGroup[]>("memory/account");
  } catch (error) {
    if (!(error instanceof MissingRpcRoute)) throw error;
    const [spaces, records, notes] = await Promise.all([
      rpc<MobileSpaceNavigation>("spaces/list"),
      rpc<MemoryRecord[]>("memory/listRecords").catch((failure) => {
        if (failure instanceof MissingRpcRoute) return [];
        throw failure;
      }),
      rpc<MemoryDocument[]>("memory/list", { scope: "user" }),
    ]);
    return legacyMemoryGroups(spaces.current, records, notes);
  }
}
