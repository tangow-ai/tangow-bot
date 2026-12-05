import type { RunRecap } from "@tangow/contracts";
import type { RecapRead } from "@tangow/core";
import { useCallback, useEffect, useState } from "react";
import { rpc } from "./api";

/** What a run left in its thread, read once `open`, and again once its `status` moves. */
export function useRunRecap(runId: string, status: string, open: boolean) {
  const [read, setRead] = useState<RecapRead | null>(null);
  // A new status makes what was read stale.
  useEffect(() => setRead(null), [status]);
  const load = useCallback(() => {
    setRead({ kind: "loading" });
    rpc<RunRecap>("runs/recap", { runId }).then(
      (recap) => setRead({ kind: "ready", recap }),
      () => setRead({ kind: "failed" }),
    );
  }, [runId]);
  useEffect(() => {
    if (open && read === null) load();
  }, [open, read, load]);
  return { read, retry: load };
}
