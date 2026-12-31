import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { RunDetails } from "@tangow/core";
import { formatShortDuration, ReasoningDisclosure } from "@tangow/ui-web";
import { Fragment, useState } from "react";
import { useStepCalls } from "./AgentSteps";

/**
 * What a run recorded about itself, folded under its model and duration. `inLog` beside the run's
 * whole log, which already draws its tool calls: the line says the raw outcome in their place.
 */
export function RunFacts({
  details: { run, model, calls },
  inLog = false,
}: {
  details: RunDetails;
  inLog?: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const { lines, detail } = useStepCalls(inLog ? [] : calls);
  const stepCount = lines.length;
  const summary = [
    model,
    inLog ? run.status : null,
    run.durationMs === null ? null : formatShortDuration(run.durationMs),
    stepCount > 0 ? plural(stepCount, { one: "# step", other: "# steps" }) : null,
  ]
    .filter((fact) => fact !== null)
    .join(" · ");
  const { routing } = run;
  // What the run recorded, as recorded: only the labels are translated.
  const rows: [label: string, value: string | null | undefined][] = [
    [t`Model`, model],
    [t`Effort`, run.effort ?? "—"],
    [t`Routing`, routing?.mode],
    [t`Requested`, routing?.requestedCategory],
    [t`Category`, routing?.category],
    [t`Fallback`, routing?.fallback],
    [t`Trigger`, run.trigger],
    [
      t`Tokens`,
      run.usage
        ? t`${run.usage.inputTokens.toLocaleString()} in · ${run.usage.outputTokens.toLocaleString()} out`
        : null,
    ],
    [t`Started`, new Date(run.startedAt).toLocaleTimeString()],
  ];
  return (
    <>
      <ReasoningDisclosure
        className="min-w-0"
        open={open}
        onToggle={() => setOpen((value) => !value)}
        summary={<span className="text-start wrap-anywhere">{summary}</span>}
        toggleProps={{ "data-testid": "run-details-toggle" }}
      >
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
          {rows.map(([label, value]) =>
            value ? (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd className="break-words text-foreground">{value}</dd>
              </Fragment>
            ) : null,
          )}
          <dt>
            <Trans>Run</Trans>
          </dt>
          <dd className="truncate font-mono text-mono text-foreground select-all">{run.runId}</dd>
        </dl>
        {lines}
      </ReasoningDisclosure>
      {detail}
    </>
  );
}
