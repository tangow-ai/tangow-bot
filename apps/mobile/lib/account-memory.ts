import type {
  AccountMemoryGroup,
  MemoryDocument,
  MemoryObservation,
  MemoryRecord,
  NightApp,
} from "@tangow/contracts";
import { legacyMemoryGroups } from "@tangow/core";
import type { MobileSpaceNavigation } from "./api";
import { MissingRpcRoute, rpc } from "./api";

const pendingWrites = new Set<Promise<unknown>>();

async function trackWrite(request: Promise<unknown>) {
  pendingWrites.add(request);
  try {
    await request;
  } finally {
    pendingWrites.delete(request);
  }
}

export function deleteAccountMemory(id: string) {
  return trackWrite(rpc("memory/delete", { id, account: true }));
}

export function setNightRead(input: Pick<NightApp, "id" | "kind" | "nightRead">) {
  return trackWrite(rpc("memory/setNightRead", input));
}

async function nightRows<T>(route: string) {
  // Back can refocus Memory while the switch on the detail page is still saving.
  if (pendingWrites.size) await Promise.allSettled(pendingWrites);
  try {
    return await rpc<T[]>(route);
  } catch (error) {
    if (error instanceof MissingRpcRoute) return [];
    throw error;
  }
}

export const nightApps = () => nightRows<NightApp>("memory/nightApps");
export const observations = () => nightRows<MemoryObservation>("memory/observations");

export async function accountMemory() {
  if (pendingWrites.size) await Promise.allSettled(pendingWrites);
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
