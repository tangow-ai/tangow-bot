import type { RunRecap } from "@tangow/contracts";
import type { RecapRead } from "@tangow/core";
import { useCallback, useEffect, useState } from "react";
import { rpc } from "./api";

/** What a finished run left in its thread, read when its result opens. */
export function useRunRecap(runId: string) {
  const [read, setRead] = useState<RecapRead>({ kind: "loading" });
  const load = useCallback(() => {
    setRead({ kind: "loading" });
    rpc<RunRecap>("runs/recap", { runId }).then(
      (recap) => setRead({ kind: "ready", recap }),
      () => setRead({ kind: "failed" }),
    );
  }, [runId]);
  useEffect(load, [load]);
  return { read, retry: load };
}
