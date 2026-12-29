import type { SessionEntry, SessionEntryOf } from "@tangow/contracts";
import { classifyRunFailure } from "../run-failure.js";
import type { StepCall } from "./child-sessions.js";
import { stepCalls } from "./child-sessions.js";
import { projectThreadItems } from "./project-ui.js";

/** What a run recorded about itself: its model, why and when it ran, its cost and its tool calls. */
export type RunDetails = NonNullable<ReturnType<typeof runDetails>>;

/**
 * Reads the facts of `runId` (else of the log's first run) from its own log. Undefined when the
 * log has no start for it: a run from before the log, or one past the read's cap.
 */
export function runDetails(entries: readonly SessionEntry[], runId?: string) {
  const started = entries.find(
    (entry): entry is SessionEntryOf<"run.started"> =>
      entry.type === "run.started" && (!runId || entry.runId === runId),
  );
  if (!started) return undefined;
  const finished = entries.find(
    (entry): entry is SessionEntryOf<"run.finished"> =>
      entry.type === "run.finished" && entry.runId === started.runId,
  );
  const outcome = finished?.payload;
  const { model, effort, routing, trigger } = started.payload;
  const calls: StepCall[] = projectThreadItems(entries).flatMap((item) =>
    item.kind === "message" && item.role === "bot" && item.runId === started.runId
      ? item.blocks.flatMap((block) => (block.kind === "steps" ? stepCalls(block) : []))
      : [],
  );
  return {
    run: {
      runId: started.runId,
      model,
      effort,
      ...(routing ? { routing } : {}),
      trigger: trigger.kind,
      startedAt: started.ts,
      status: outcome?.status ?? ("running" as const),
      failureKind:
        outcome?.status === "failed" ? classifyRunFailure("failed", outcome.error) : null,
      usage: outcome?.usage ?? null,
      durationMs: finished ? Date.parse(finished.ts) - Date.parse(started.ts) : null,
    },
    /** The model that ran, as `provider/model`: the one routing picked, when it did. */
    model: routing ? `${routing.provider}/${routing.modelId}` : `${model.provider}/${model.id}`,
    calls,
  };
}
