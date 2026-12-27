import type { MessageBlock, ThreadEntry } from "@tangow/contracts";
import { projectThreadView, stepCallTitle } from "@tangow/core";
import { formatShortDuration } from "../../mobile/lib/format-elapsed.js";
import { t } from "./text.js";
import { unwrap } from "./wire.js";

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
  const steps = count === 1 ? t("1 step") : t("{count} steps", { count });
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
  const c = calls[index];
  if (!c) throw Error();
  return JSON.stringify({ input: limit(c.input), output: limit(c.output), session: c.sessionId });
}
export function helperText(raw: string) {
  if (!debugging) throw Error();
  const { entries } = unwrap<{ entries: ThreadEntry[] }>(raw);
  return projectThreadView(entries)
    .rows.flatMap(({ item }) =>
      item.kind === "message"
        ? item.blocks.flatMap((b) =>
            b.kind === "text" ? [limit(b.text)] : b.kind === "steps" ? [summary(b)] : [],
          )
        : [],
    )
    .filter(Boolean);
}
