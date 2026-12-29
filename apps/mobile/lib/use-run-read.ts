import type { RunRecap, SessionEntries } from "@tangow/contracts";
import type { RecapRead, RunDetails } from "@tangow/core";
import { runDetails } from "@tangow/core";
import { useCallback, useEffect, useState } from "react";
import { rpc } from "./api";

function useRunRead<T>(runId: string, read: (runId: string) => Promise<T>) {
  const [value, setValue] = useState<T | "loading" | "failed">("loading");
  const load = useCallback(() => {
    setValue("loading");
    read(runId).then(setValue, () => setValue("failed"));
  }, [runId, read]);
  useEffect(load, [load]);
  return { read: value, retry: load };
}

const readRecap = (runId: string) => rpc<RunRecap>("runs/recap", { runId });
const readDetails = (runId: string): Promise<RunDetails | undefined> =>
  rpc<SessionEntries>("runs/entries", { runId }).then(({ entries }) => runDetails(entries, runId));

/** What a run left in its thread, read when its result opens. */
export function useRunRecap(runId: string): { read: RecapRead; retry: () => void } {
  const { read, retry } = useRunRead(runId, readRecap);
  return {
    read: typeof read === "string" ? { kind: read } : { kind: "ready", recap: read },
    retry,
  };
}

/** What a run recorded about itself, undefined when its log does not say. */
export function useRunDetails(runId: string) {
  return useRunRead(runId, readDetails);
}
