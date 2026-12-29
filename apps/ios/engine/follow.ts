import type { MessageBlock } from "@tangow/contracts";
import type { RunDetails } from "@tangow/core";
import { stepCallTitle } from "@tangow/core";
import { formatShortDuration } from "../../mobile/lib/format-elapsed.js";
import { dateLocale, t } from "./text.js";

type Steps = Extract<MessageBlock, { kind: "steps" }>;
type Call = NonNullable<Steps["steps"][number]["calls"]>[number];
export let debugging = false;
export function debug(on: boolean) {
  debugging = on;
  return "true";
}
const limit = (value: string, n = 16384) =>
  value.length <= n ? value : `${value.slice(0, n).replace(/[\uD800-\uDBFF]$/, "")}…`;
export function summary(block: Steps) {
  const count = block.steps.reduce((sum, s) => sum + (s.calls?.length || s.count), 0);
  if (!count) return;
  const steps = stepCount(count);
  return block.durationMs === undefined
    ? steps
    : t("Thought for {duration} · {steps}", {
        duration: formatShortDuration(block.durationMs),
        steps,
      });
}
export function inspect(block: Steps | undefined, index: number) {
  if (!debugging || !block) throw Error();
  const calls: Call[] = [];
  for (const step of block.steps) {
    if (step.calls?.length) calls.push(...step.calls.slice(0, 1000 - calls.length));
    else
      for (let i = 0; i < step.count && calls.length < 1000; i++)
        calls.push({ name: step.label, input: "", output: "" });
    if (calls.length === 1000) break;
  }
  if (index < 0) return JSON.stringify(calls.map((c) => limit(stepCallTitle(c), 256)));
  return payload(calls[index]);
}
function payload(c: Call | undefined) {
  if (!c) throw Error();
  return JSON.stringify({ input: limit(c.input), output: limit(c.output), session: c.sessionId });
}

function stepCount(count: number) {
  return count === 1 ? t("1 step") : t("{count} steps", { count });
}

const reports = new Map<string, RunDetails["calls"]>();

export function factsView(key: string, { run, model, calls }: RunDetails) {
  const summary = [
    model,
    run.durationMs === null ? null : formatShortDuration(run.durationMs),
    calls.length ? stepCount(calls.length) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const { routing, usage } = run;
  const rows = [
    [t("Model"), model],
    [t("Effort"), run.effort ?? "—"],
    [t("Routing"), routing?.mode],
    [t("Requested"), routing?.requestedCategory],
    [t("Category"), routing?.category],
    [t("Fallback"), routing?.fallback],
    [t("Trigger"), run.trigger],
    [
      t("Tokens"),
      usage &&
        t("{input} in · {output} out", { input: usage.inputTokens, output: usage.outputTokens }),
    ],
    [t("Started"), new Date(run.startedAt).toLocaleTimeString(dateLocale())],
    [t("Run"), run.runId],
  ].flatMap(([label, value]) => (value ? [{ label, value }] : []));
  reports.set(key, calls);
  return JSON.stringify({ summary, rows, calls: calls.map((c) => limit(c.name, 256)) });
}

export function reportCall(key: string, index: number) {
  return payload(reports.get(key)?.[index]);
}

export function releaseReport(key: string) {
  return JSON.stringify(reports.delete(key));
}
